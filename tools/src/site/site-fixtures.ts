import type { Sandbox } from '../lib/sandbox.js';
import type { Structure } from '../lib/site-routes.js';
import { SEARCH_INDEX } from './gen-search-index.js';
import { publicRoot } from './site-output.js';

export const SITE_GITIGNORE = ['site/dist/', 'site/.astro/', 'site/coverage/', ''].join('\n');

const hub = (description: string, tags: string[] = ['caching', 'performance']) => ({
  description,
  intro: `${description}.`,
  tags,
});

export const STRUCTURE: Structure = {
  areas: [
    { id: 'patterns', label: 'Patterns', hub: hub('Reusable answers'), pages: [] },
    {
      id: 'caching',
      label: 'Caching',
      nestUnder: 'patterns',
      hub: hub('Keeping answers close'),
      pages: [
        { slug: 'alpha', label: 'Alpha', source: 'docs/patterns/caching/alpha.md', route: '/patterns/caching/alpha.html' },
        { slug: 'beta', label: 'Beta', source: 'docs/patterns/caching/beta.md' },
      ],
    },
    {
      id: 'hazards',
      label: 'Hazards',
      hub: hub('What goes wrong', ['resilience', 'caching']),
      pages: [{ slug: 'gamma', label: 'Gamma', source: 'docs/hazards/gamma.md' }],
    },
  ],
};

export function frontmatter(title: string, extra: Record<string, string> = {}): string {
  const keys: Record<string, string> = {
    title,
    description: `What ${title} does`,
    area: 'caching',
    owner: 'Oleksandr Derechei',
    tags: '[caching, performance]',
    status: 'stable',
    ...extra,
  };
  return ['---', ...Object.entries(keys).map(([k, v]) => `${k}: ${v}`), '---', ''].join('\n');
}

export const TAGS_JSON = `${JSON.stringify(
  {
    version: 1,
    updated: '2026-09-24',
    note: 'Fixture tags.',
    facets: { topic: 't', skill: 's', language: 'l' },
    terms: [
      { id: 'caching', facet: 'topic', label: 'Caching topic', definition: 'd' },
      { id: 'resilience', facet: 'topic', definition: 'd' },
      { id: 'performance', facet: 'skill', definition: 'd' },
    ],
  },
  null,
  2,
)}\n`;

export const GLOSSARY_JSON = `${JSON.stringify(
  {
    version: 1,
    updated: '2026-09-24',
    note: 'Fixture glossary.',
    terms: [{ id: 'breaker', term: 'Circuit breaker', definition: 'Stops the calls to a failing dependency.', aliases: [] }],
  },
  null,
  2,
)}\n`;

export function docsTree(sb: Sandbox, structure: Structure = STRUCTURE): void {
  sb.write('.gitignore', SITE_GITIGNORE);
  sb.write('docs/data/site-structure.json', `${JSON.stringify(structure, null, 2)}\n`);
  sb.write('docs/data/tags.json', TAGS_JSON);
  sb.write(
    'docs/patterns/caching/alpha.md',
    `${frontmatter('Alpha')}\n# Alpha\n\nAlpha keeps answers. See [Beta](./beta.md#why) and [Gamma](../../hazards/gamma.md).\n`,
  );
  sb.write('docs/patterns/caching/beta.md', `${frontmatter('Beta', { tags: '[resilience]' })}\n# Beta\n\nBeta.\n`);
  sb.write('docs/hazards/gamma.md', `${frontmatter('Gamma', { area: 'hazards' })}\n# Gamma\n\nGamma.\n`);
}

export const markup = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const PRE_PAINT_SCRIPT = "try{var m=localStorage.getItem('odere-pro-mode');if(m)document.documentElement.dataset.mode=m}catch(e){}";

export const SIDE_PRE_PAINT_SCRIPT =
  "(function(){var r=document.documentElement;function g(k){try{return localStorage.getItem('odere-pro-'+k)}catch(e){return null}}['left','right'].forEach(function(s){var w=g(s+'-width');if(/^(\\d{1,2}|100)$/.test(w))r.style.setProperty('--ui-side-now-'+s,w/100);if(g(s+'-collapsed')==='true')r.setAttribute('data-'+s+'-collapsed','')})})()";

export interface BuiltPage {
  readonly route: string;
  readonly title: string;
  readonly area: string;
  readonly body: string;
  readonly description?: string;
  readonly owner?: string;
  readonly status?: string;
  readonly tags?: string;
  readonly aliases?: readonly string[];
  readonly solves?: readonly string[];
  readonly place?: { readonly kind: string; readonly band: string; readonly group: string };
  readonly opening?: string;
  readonly markdown?: boolean;
  readonly record?: boolean;
  readonly noindex?: boolean;
}

export const address = (route: string): string => `${publicRoot().pathname}${route === '/index.html' ? '' : route.slice(1)}`;

export function publishedUrl(route: string): string {
  return `${publicRoot().origin}${address(route)}`;
}

export const PAGE_CSS = '_astro/style.fixture.css';

export const PAGE_JS = '_astro/frame.fixture.js';

export function builtPage(p: BuiltPage): string {
  const meta = (name: string, content: string): string => `<meta name="${name}" content="${markup(content)}">`;
  const description = p.description ?? `What ${p.title} does`;
  const sibling = (type: string, extension: string): string => `<link rel="alternate" type="${type}" href="${address(p.route.replace(/\.html$/, extension))}">`;
  const url = publishedUrl(p.route);
  return [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
    `<title>${markup(p.title)} · KB</title>`,
    meta('description', description),
    p.noindex === true ? meta('robots', 'noindex, follow') : `<link rel="canonical" href="${url}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${publicRoot().href}og.png">`,
    meta('kb:area', p.area),
    meta('kb:status', p.status ?? 'stable'),
    meta('kb:owner', p.owner ?? 'Test Owner'),
    meta('kb:tags', p.tags ?? 'caching,performance'),
    ...(p.place === undefined ? [] : [meta('kb:kind', p.place.kind), meta('kb:band', p.place.band), meta('kb:group', p.place.group)]),
    ...(p.aliases ?? []).map((alias) => meta('kb:alias', alias)),
    ...(p.solves ?? []).map((symptom) => meta('kb:solves', symptom)),
    p.markdown === true ? sibling('text/markdown', '.md') : '',
    p.record === true ? sibling('application/json', '.json') : '',
    `<script>${PRE_PAINT_SCRIPT}</script>`,
    `<script>${SIDE_PRE_PAINT_SCRIPT}</script>`,
    `<script type="application/ld+json" data-kb="page">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'TechArticle', headline: p.title, url })}</script>`,
    `<link rel="stylesheet" href="${address(`/${PAGE_CSS}`)}">`,
    `<script type="module" src="${address(`/${PAGE_JS}`)}"></script>`,
    '</head><body><a href="#main">Skip to the content</a>',
    `<header><nav aria-label="Areas"><a href="${address('/index.html')}">Home</a></nav></header>`,
    `<main id="main" tabindex="-1"><article class="ui-doc-layout"><h1>${markup(p.title)}</h1>${p.opening ?? `<p class="ui-lead">${markup(description)}</p>`}`,
    p.place === undefined ? p.body : `<article class="ui-markdown" data-kb-region="knowledge">${p.body}</article>`,
    '</article></main></body></html>\n',
  ].join('');
}

const link = (route: string, title: string): string => `<a class="ui-link" href="${address(route)}">${title}</a>`;

const rows = (...links: string[]): string => `<section class="ui-section" id="pages-1" data-section><h2>Pages</h2><ul>${links.map((a) => `<li>${a}</li>`).join('')}</ul></section>`;

const section = (words: string): string => `<section class="ui-section" id="description" data-section><h2>What it is</h2><p><span id="description-p-1" tabindex="-1"></span>${words}</p></section>`;

const CACHING = { kind: 'pattern', band: 'caching', group: 'caching' } as const;

export const BUILT: readonly BuiltPage[] = [
  { route: '/index.html', title: 'KB', area: 'patterns', body: rows(link('/patterns.html', 'Patterns'), link('/hazards.html', 'Hazards')) },
  { route: '/patterns.html', title: 'Patterns', area: 'patterns', body: rows(link('/patterns/caching.html', 'Caching')) },
  {
    route: '/patterns/caching.html',
    title: 'Caching',
    area: 'caching',
    body: rows(link('/patterns/caching/alpha.html', 'Alpha'), link('/patterns/caching/beta.html', 'Beta')),
  },
  {
    route: '/patterns/caching/alpha.html',
    title: 'Alpha',
    area: 'caching',
    place: CACHING,
    markdown: true,
    aliases: ['First'],
    solves: ['my answers, kept far away'],
    body: section(`Alpha. See ${link('/patterns/caching/beta.html#description', 'Beta')}.`),
  },
  { route: '/patterns/caching/beta.html', title: 'Beta', area: 'caching', place: CACHING, markdown: true, body: section('Beta.') },
  { route: '/hazards.html', title: 'Hazards', area: 'hazards', body: rows(link('/hazards/gamma.html', 'Gamma')) },
  {
    route: '/hazards/gamma.html',
    title: 'Gamma',
    area: 'hazards',
    place: { kind: 'hazard', band: 'hazards', group: 'hazards' },
    markdown: true,
    body: section('Gamma.'),
  },
];

const HUBS: ReadonlySet<string> = new Set(['/patterns.html', '/patterns/caching.html', '/hazards.html']);

export function builtAssets(sb: Sandbox, dist = 'site/dist'): void {
  sb.write(`${dist}/${PAGE_CSS}`, ':root { color-scheme: light dark; }\n');
  sb.write(`${dist}/${PAGE_JS}`, 'export {};\n');
  sb.write(`${dist}/og.png`, 'png');
}

export function builtSite(sb: Sandbox, dist = 'site/dist'): void {
  sb.write('docs/data/site-structure.json', `${JSON.stringify(STRUCTURE, null, 2)}\n`);
  sb.write('docs/data/glossary.json', GLOSSARY_JSON);
  sb.write('docs/data/search-synonyms.json', '{}');
  builtAssets(sb, dist);
  for (const p of BUILT) sb.write(`${dist}${p.route}`, builtPage(p));
  const manifest = BUILT.map((p) => ({
    route: p.route,
    title: p.title,
    description: `What ${p.title} does`,
    area: p.area,
    status: 'stable',
    tags: ['caching', 'performance'],
    ...(p.aliases === undefined ? {} : { aliases: p.aliases, solves: p.solves }),
    headings: p.place === undefined ? [] : [{ depth: 2, id: 'description', text: 'What it is' }],
  }));
  sb.write(`${dist}/index.json`, `${JSON.stringify({ generator: 'fixture', pages: manifest }, null, 2)}\n`);
  sb.write(`${dist}/${SEARCH_INDEX}`, `${JSON.stringify({ pages: manifest.filter((p) => !HUBS.has(p.route)), terms: [] })}\n`);
  for (const area of STRUCTURE.areas) {
    const folder = area.nestUnder === undefined ? area.id : `${area.nestUnder}/${area.id}`;
    for (const row of area.pages) {
      const route = row.route ?? `/${folder}/${row.slug}.html`;
      if (!sb.exists(row.source)) sb.write(row.source, `${frontmatter(row.label)}\n# ${row.label}\n`);
      sb.write(`${dist}${route.replace(/\.html$/, '.md')}`, sb.read(row.source));
    }
  }
}

export interface SeoPage {
  readonly route: string;
  readonly title: string;
  readonly description?: string | null;
  readonly canonical?: string | null;
  readonly ogUrl?: string | null;
  readonly ldUrl?: string | null;
  readonly ogImage?: string | null;
  readonly noindex?: boolean;
}

export function seoPage(p: SeoPage): string {
  const url = publishedUrl(p.route);
  const pick = (value: string | null | undefined): string | null => (value === undefined ? url : value);
  const canonical = pick(p.canonical);
  const ogUrl = pick(p.ogUrl);
  const ldUrl = pick(p.ldUrl);
  const ogImage = p.ogImage === undefined ? `${publicRoot().href}og.png` : p.ogImage;
  const description = p.description === undefined ? `What ${p.title} is for.` : p.description;
  const ld = ldUrl === null ? {} : { url: ldUrl };
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    `<title>${p.title}</title>`,
    description === null ? '' : `<meta name="description" content="${description}">`,
    canonical === null ? '' : `<link rel="canonical" href="${canonical}">`,
    ogUrl === null ? '' : `<meta property="og:url" content="${ogUrl}">`,
    ogImage === null ? '' : `<meta property="og:image" content="${ogImage}">`,
    p.noindex === true ? '<meta name="robots" content="noindex, follow">' : '',
    `<script type="application/ld+json" data-kb="page">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'TechArticle', ...ld })}</script>`,
    '</head>',
    `<body><h1>${p.title}</h1></body>`,
    '</html>',
    '',
  ].join('\n');
}

export function seoSitemap(urls: readonly string[]): string {
  return `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
}

export function seoSite(sb: Sandbox, dist = 'site/dist'): void {
  sb.write(`${dist}/index.html`, seoPage({ route: '/index.html', title: 'Home' }));
  sb.write(`${dist}/patterns/a.html`, seoPage({ route: '/patterns/a.html', title: 'A pattern' }));
  sb.write(`${dist}/marks.html`, seoPage({ route: '/marks.html', title: 'My marks', noindex: true }));
  sb.write(`${dist}/og.png`, 'png');
  sb.write(
    `${dist}/sitemap-index.xml`,
    `<sitemapindex><sitemap><loc>${publishedUrl('/sitemap-0.xml')}</loc></sitemap></sitemapindex>`,
  );
  sb.write(`${dist}/sitemap-0.xml`, seoSitemap([publishedUrl('/index.html'), publishedUrl('/patterns/a.html')]));
}
