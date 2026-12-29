import fs from 'node:fs';
import path from 'node:path';

import { attrValue, decode, elements, jsonLdBlocks, metaContent, parseAttrs, stripTags, tags } from '../lib/built-page.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { isFolderStub } from '../lib/site-routes.js';
import { DIST, publicRoot } from '../site/site-output.js';

export const DESCRIPTION_MAX = 160;

export interface SeoFacts {
  readonly title: string;
  readonly description: string | null;
  readonly canonical: string | undefined;
  readonly ogUrl: string | undefined;
  readonly ogImage: string | undefined;
  readonly ldUrl: string | undefined;
  readonly noindex: boolean;
}

export function metaProperty(html: string, property: string): string | undefined {
  for (const t of tags(html)) {
    if (t.closing || t.name !== 'meta') continue;
    const attrs = parseAttrs(t.source);
    if (attrValue(attrs, 'property') === property) return attrValue(attrs, 'content');
  }
  return undefined;
}

export function canonicalOf(html: string): string | undefined {
  for (const t of tags(html)) {
    if (t.closing || t.name !== 'link') continue;
    const attrs = parseAttrs(t.source);
    if (attrValue(attrs, 'rel') === 'canonical') return attrValue(attrs, 'href');
  }
  return undefined;
}

export function jsonLdUrl(html: string): string | undefined {
  const block = jsonLdBlocks(html)[0];
  if (block === undefined) return undefined;
  try {
    const url = (JSON.parse(block) as { url?: unknown }).url;
    return typeof url === 'string' ? url : undefined;
  } catch {
    return undefined;
  }
}

export function seoFacts(html: string): SeoFacts {
  const title = elements(html, (name) => name === 'title')[0];
  const description = metaContent(html, 'description');
  return {
    title: title === undefined ? '' : decode(stripTags(html.slice(title.innerStart, title.innerEnd))).trim(),
    description: description === null ? null : decode(description),
    canonical: canonicalOf(html),
    ogUrl: metaProperty(html, 'og:url'),
    ogImage: metaProperty(html, 'og:image'),
    ldUrl: jsonLdUrl(html),
    noindex: /\bnoindex\b/i.test(metaContent(html, 'robots') ?? ''),
  };
}

export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => decode(m[1] as string).trim());
}

function htmlFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const next = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(next);
      else if (e.name.endsWith('.html') && !isFolderStub(next)) out.push(next);
    }
  };
  walk('');
  return out.sort();
}

const publicUrl = (rel: string, root: string): string => (rel === 'index.html' ? root : `${root}${rel}`);

export const spec: GateSpec = {
  name: 'site-seo',
  usage: 'usage: check-site-seo [--dist <dir>]',
  options: ['--dist'],
  run(ctx: GateContext): string {
    const dist = path.resolve(ctx.root, ctx.options.get('--dist') ?? DIST);
    const shown = (rel: string): string => path.relative(ctx.root, path.join(dist, rel));
    if (!fs.existsSync(dist)) {
      ctx.fail(path.relative(ctx.root, dist) || '.', 'is missing — make site-build writes the site');
      return '';
    }
    const root = publicRoot().href;
    const titles = new Map<string, string[]>();
    const indexable = new Set<string>();
    let pages = 0;

    for (const rel of htmlFiles(dist)) {
      pages += 1;
      const file = shown(rel);
      const facts = seoFacts(fs.readFileSync(path.join(dist, rel), 'utf8'));

      if (facts.title === '') ctx.fail(file, 'has no <title>. site/src/layouts/Page.astro writes one from the page title');
      else titles.set(facts.title, [...(titles.get(facts.title) ?? []), file]);

      if (facts.description === null || facts.description.trim() === '') {
        ctx.fail(file, 'has no meta description — it comes from the page description (frontmatter or hub row)');
      } else if (facts.description.length > DESCRIPTION_MAX) {
        ctx.fail(file, `has a ${facts.description.length}-character meta description, over ${DESCRIPTION_MAX} — shorten the description at its source`);
      }

      const own = publicUrl(rel, root);
      const said = { 'canonical link': facts.canonical, 'og:url': facts.ogUrl, 'JSON-LD url': facts.ldUrl };
      for (const [name, url] of Object.entries(said)) {
        if (url === own || (name === 'canonical link' && url === undefined && facts.noindex)) continue;
        ctx.fail(file, `has ${name} ${url ?? '(none)'}, not its own address ${own}`);
      }
      if (!facts.noindex) indexable.add(own);

      if (facts.ogImage === undefined) ctx.fail(file, 'has no og:image. site/src/layouts/Page.astro names the picture that every page carries');
      else if (!facts.ogImage.startsWith(root)) ctx.fail(file, `has og:image ${facts.ogImage}, outside the published root ${root}`);
      else if (!fs.existsSync(path.join(dist, facts.ogImage.slice(root.length)))) {
        ctx.fail(file, `has og:image ${facts.ogImage}, a file the build did not write`);
      }
    }

    for (const [title, files] of titles) {
      if (files.length > 1) ctx.fail(files[0] as string, `shares its title "${title}" with ${files.slice(1).join(', ')}`);
    }

    const sitemaps = fs.readdirSync(dist).filter((f) => /^sitemap-\d+\.xml$/.test(f));
    if (sitemaps.length === 0) ctx.fail(shown('sitemap-index.xml'), 'lists no sitemap file — the sitemap integration writes sitemap-0.xml');
    const listed = new Set(sitemaps.flatMap((f) => sitemapLocs(fs.readFileSync(path.join(dist, f), 'utf8'))));
    for (const url of [...indexable].sort()) {
      if (!listed.has(url)) ctx.fail(shown('sitemap-0.xml'), `does not list ${url}, an indexable page`);
    }
    for (const url of [...listed].sort()) {
      if (!indexable.has(url)) ctx.fail(shown('sitemap-0.xml'), `lists ${url}, which is no indexable page's canonical address`);
    }

    return `[${ctx.name}] ${pages} page(s): titles their own, descriptions within ${DESCRIPTION_MAX}, canonical, og:url and JSON-LD url agree under ${root}, every og:image built; the sitemap lists the ${indexable.size} indexable page(s)`;
  },
};

main(spec, import.meta.url);
