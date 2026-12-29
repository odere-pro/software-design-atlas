import fs from 'node:fs';
import path from 'node:path';

import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { isFolderStub } from '../lib/site-routes.js';
import { DIST } from '../site/site-output.js';

export const CHROME_MAX = 0.8;

export const CHROME_BAND = 0.7;

export const BAND_FILE = 'docs/data/allow/site-a11y.json';

export function readBandMax(ctx: GateContext): number | null {
  const abs = path.join(ctx.root, BAND_FILE);
  if (!fs.existsSync(abs)) {
    ctx.fail(BAND_FILE, 'is missing — it holds bandMax, the most pages the chrome warning band may hold');
    return null;
  }
  let max: unknown;
  try {
    max = (JSON.parse(fs.readFileSync(abs, 'utf8')) as { bandMax?: unknown } | null)?.bandMax;
  } catch {
    ctx.fail(BAND_FILE, 'is not valid JSON');
    return null;
  }
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 0) {
    ctx.fail(BAND_FILE, 'has no bandMax (a whole number from 0)');
    return null;
  }
  return max;
}

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

export interface Tag {
  name: string;
  attrs: string;
  closing: boolean;
  empty: boolean;
}

export function tags(html: string): Tag[] {
  const out: Tag[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>])*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const name = (m[2] as string).toLowerCase();
    out.push({
      name,
      attrs: m[3] as string,
      closing: m[1] === '/',
      empty: m[4] === '/' || VOID_ELEMENTS.has(name),
    });
  }
  return out;
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}=("[^"]*"|'[^']*')`, 'i').exec(attrs);
  return m ? (m[1] as string).slice(1, -1) : null;
};

export function orphanedOptions(html: string): string[] {
  const out: string[] = [];
  const stack: boolean[] = [];
  let inListbox = 0;
  for (const tag of tags(html)) {
    if (tag.closing) {
      if (stack.length > 0 && stack.pop() === true) inListbox -= 1;
      continue;
    }
    const role = attr(tag.attrs, 'role');
    const isListbox = role === 'listbox';
    if (role === 'option' && inListbox === 0) {
      const id = attr(tag.attrs, 'id');
      out.push(
        `role="option" on ${id === null ? `<${tag.name}>` : `#${id}`} with no role="listbox" ` +
          'ancestor — an option outside a listbox is announced to nobody, and a ' +
          'combobox pointing aria-activedescendant at it is pointing out of its own widget',
      );
    }
    if (tag.empty) continue;
    stack.push(isListbox);
    if (isListbox) inListbox += 1;
  }
  return out;
}

const isSkipLink = (tag: Tag): boolean => !tag.closing && tag.name === 'a' && (attr(tag.attrs, 'href') ?? '').startsWith('#');

export function skipLinkFinding(list: readonly Tag[], ids: ReadonlySet<string>): string | null {
  const first = list.find((tag) => !tag.closing && tag.name === 'a');
  if (first === undefined || !isSkipLink(first)) return 'the first link of the page does not skip to the content. The frame of the kit writes it';
  const target = (attr(first.attrs, 'href') as string).slice(1);
  return ids.has(target) ? null : `the skip link goes to #${target}, and no element has that id`;
}

export function reorderedStops(list: readonly Tag[]): string[] {
  return list.flatMap((tag) => {
    const at = tag.closing ? null : attr(tag.attrs, 'tabindex');
    return at !== null && Number(at) > 0 ? [`tabindex="${at}" on <${tag.name}> changes the order of the keyboard stops. Use 0 or -1`] : [];
  });
}

export function imagesWithoutAlt(html: string): string[] {
  const out: string[] = [];
  for (const tag of tags(html)) {
    if (tag.name !== 'img' || tag.closing) continue;
    if (/(?:^|\s)alt(?:\s|=|$)/i.test(tag.attrs)) continue;
    const src = attr(tag.attrs, 'src');
    out.push(
      `<img${src === null ? '' : ` src="${src}"`}> has no alt attribute — a screen reader ` +
        'announces the file name instead. Describe it, or write alt="" to say it is decorative',
    );
  }
  return out;
}

export function svgHasName(list: readonly Tag[], i: number, ids: ReadonlySet<string>): boolean {
  const svg = list[i] as Tag;
  const ref = attr(svg.attrs, 'aria-labelledby');
  if (ref !== null && ref.split(/\s+/).some((r) => r !== '' && ids.has(r))) return true;
  const label = attr(svg.attrs, 'aria-label');
  if (label !== null && label.trim() !== '') return true;
  if (svg.empty) return false;
  let nested = 0;
  for (let j = i + 1; j < list.length; j += 1) {
    const tag = list[j] as Tag;
    if (tag.name === 'svg') {
      if (tag.closing) {
        if (nested === 0) return false;
        nested -= 1;
      } else if (!tag.empty) nested += 1;
      continue;
    }
    if (tag.name === 'title' && !tag.closing && nested === 0) return true;
  }
  return false;
}

const namesItsContent = (tag: Tag): boolean => /^(?:group|img|figure)$/.test(attr(tag.attrs, 'role') ?? '') && (attr(tag.attrs, 'aria-label') ?? '').trim() !== '';

export function unnamedGraphics(html: string): string[] {
  const list = tags(html);
  const ids = idsOf(list);
  const out: string[] = [];
  const seen = new Set<string>();
  const stack: boolean[] = [];
  let hidden = 0;
  for (let i = 0; i < list.length; i += 1) {
    const tag = list[i] as Tag;
    if (tag.closing) {
      if (stack.length > 0 && stack.pop() === true) hidden -= 1;
      continue;
    }
    const hides = attr(tag.attrs, 'aria-hidden') === 'true' || namesItsContent(tag);
    if (tag.name === 'svg' && hidden === 0 && !hides && !svgHasName(list, i, ids)) {
      const id = attr(tag.attrs, 'id');
      const cls = attr(tag.attrs, 'class');
      const which = id !== null ? ` id="${id}"` : cls !== null ? ` class="${cls}"` : '';
      if (!seen.has(which)) {
        seen.add(which);
        out.push(
          `<svg${which}> has no accessible name — an inline SVG with a role and no <title>, ` +
            'aria-label or resolving aria-labelledby is announced as silence. A diagram is named ' +
            'by the frame around it, which site/src writes; ' +
            'a picture with nothing to say is aria-hidden="true" instead',
        );
      }
    }
    if (tag.empty) continue;
    stack.push(hides);
    if (hides) hidden += 1;
  }
  return out;
}

export const CHROME_ALLOWLIST: ReadonlyMap<string, string> = new Map<string, string>();

const stripTags = (html: string): string =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function rightmostCompound(selector: string): string {
  let start = 0;
  let depth = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const c = selector[i] as string;
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === '[' || c === '(') depth += 1;
    else if (c === ']' || c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === ' ' || c === '\t' || c === '\n' || /[>+~]/.test(c))) {
      start = i + 1;
    }
  }
  return selector.slice(start);
}

export function focusVisibleCompounds(css: string): string[] {
  const out: string[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const m of clean.matchAll(/(?:^|[};{])([^{};]*:focus-visible[^{};]*)\{/g)) {
    for (const selector of (m[1] as string).split(',')) {
      const s = selector.trim();
      if (!s.includes(':focus-visible')) continue;
      const last = rightmostCompound(s);
      if (last.includes(':focus-visible')) out.push(last);
    }
  }
  return out;
}

export function compoundMatches(compound: string, tag: string, classAttr: string): boolean {
  let rest = compound.replace(/:focus-visible/g, '').replace(/:focus\b/g, '');
  const classes = classAttr.split(/\s+/).filter(Boolean);

  const nameMatch = /^[a-zA-Z][\w-]*/.exec(rest);
  if (nameMatch) {
    if (nameMatch[0].toLowerCase() !== tag) return false;
    rest = rest.slice(nameMatch[0].length);
  }
  if (rest.startsWith('*')) rest = rest.slice(1);

  const token = /^(?:\.((?:[\w-]|\\.)+)|\[class([~^*$|]?)=(?:"([^"]*)"|'([^']*)'|([^\]]*))\])/;
  const unescape = (s: string): string => s.replace(/\\(.)/g, '$1');
  while (rest !== '') {
    const m = token.exec(rest);
    if (!m) return false;
    if (m[1] !== undefined) {
      if (!classes.includes(unescape(m[1]))) return false;
    } else {
      const op = m[2] as string;
      const value = unescape((m[3] ?? m[4] ?? m[5]) as string);
      const ok =
        op === '^'
          ? classAttr.startsWith(value)
          : op === '*'
            ? classAttr.includes(value)
            : op === '~'
              ? classes.includes(value)
              : op === '$'
                ? classAttr.endsWith(value)
                : classAttr === value;
      if (!ok) return false;
    }
    rest = rest.slice(m[0].length);
  }
  return true;
}

export function unringedControls(list: readonly Tag[], compounds: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const tag of list) {
    if (tag.closing) continue;
    const tabindex = attr(tag.attrs, 'tabindex');
    if (tag.name !== 'button' && tag.name !== 'a' && (tabindex === null || tabindex === '-1')) continue;
    const classes = attr(tag.attrs, 'class') ?? '';
    if (classes === '' || compounds.some((compound) => compoundMatches(compound, tag.name, classes))) continue;
    seen.add(`<${tag.name} class="${classes}">`);
  }
  return [...seen].sort();
}

export function markupOnly(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi, '$1$3');
}

export function idsOf(list: readonly Tag[]): Set<string> {
  const out = new Set<string>();
  for (const t of list) {
    const id = t.closing ? null : attr(t.attrs, 'id');
    if (id !== null) out.add(id);
  }
  return out;
}

export function pageFindings(page: string): string[] {
  const html = markupOnly(page);
  const list = tags(html);
  const out: string[] = [];

  const root = list.find((t) => t.name === 'html' && !t.closing);
  if (root === undefined || !/(?:^|\s)lang=/.test(root.attrs)) out.push('missing lang attribute on <html>');

  const headings = list.filter((t) => !t.closing && /^h[1-6]$/.test(t.name)).map((t) => Number(t.name.slice(1)));
  const h1s = headings.filter((h) => h === 1).length;
  if (h1s !== 1) out.push(`${h1s} <h1> elements — a page has exactly one`);
  const firstH1 = headings.indexOf(1);
  if (firstH1 > 0) {
    out.push(`${firstH1} heading(s) before the <h1> — the page outline starts at its title`);
  }

  out.push(...orphanedOptions(html));
  out.push(...imagesWithoutAlt(html));
  out.push(...unnamedGraphics(html));

  out.push(...reorderedStops(list));

  const ids = idsOf(list);
  const skip = skipLinkFinding(list, ids);
  if (skip !== null) out.push(skip);
  for (const t of list) {
    if (t.closing) continue;
    for (const name of ['aria-describedby', 'aria-labelledby']) {
      for (const ref of (attr(t.attrs, name) ?? '').split(/\s+/)) {
        if (ref !== '' && !ids.has(ref)) out.push(`aria reference '${ref}' names no id on the page`);
      }
    }
  }

  return out;
}

export function chromeRatio(html: string): number {
  const body = stripTags(html);
  if (body.length === 0) return 0;
  const m = /<main[\s>][\s\S]*?<\/main>/i.exec(html);
  const content = m === null ? '' : stripTags(m[0]);
  return 1 - content.length / body.length;
}

const pct = (r: number): string => `${Math.round(r * 100)}%`;

export function chromeLine(
  ratio: number,
  allowlisted: boolean,
  band: number,
): { kind: 'fail' | 'band' | 'waived'; text: string } | null {
  if (allowlisted) {
    return ratio <= CHROME_MAX ? { kind: 'waived', text: `${pct(ratio)} of the page text is chrome, under the cap — its CHROME_ALLOWLIST entry can go` } : null;
  }
  if (ratio > CHROME_MAX) {
    return {
      kind: 'fail',
      text:
        `${pct(ratio)} of the page text is chrome (cap ${pct(CHROME_MAX)}) — a machine reader gets ` +
        'mostly navigation; restructure the page, or add a reasoned entry to CHROME_ALLOWLIST',
    };
  }
  if (ratio > band) {
    return { kind: 'band', text: `${pct(ratio)} of the page text is chrome, in the warning band ${pct(band)} to ${pct(CHROME_MAX)}` };
  }
  return null;
}

export function highestText(highest: { ratio: number; page: string } | null): string {
  return highest === null ? 'every page allowlisted' : `highest ${pct(highest.ratio)} on ${highest.page}`;
}

export function bandText(band: number, banded: number): string {
  return `${banded} in the warning band from ${pct(band)}`;
}

export const spec: GateSpec = {
  name: 'site-accessibility',
  usage: 'usage: check-site-a11y   (no arguments; reads site/dist)',
  run(ctx: GateContext): string {
    const dist = path.join(ctx.root, DIST);
    if (!fs.existsSync(dist)) {
      ctx.failLine(`no built site at ${DIST} — build it first: make site-build`);
      return '';
    }
    const pages: string[] = [];
    const styles: string[] = [];
    const walk = (dir: string): void => {
      for (const name of fs.readdirSync(dir).sort()) {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (name.endsWith('.html') && !isFolderStub(path.relative(dist, p))) pages.push(p);
        else if (name.endsWith('.css')) styles.push(p);
      }
    };
    walk(dist);
    if (pages.length === 0) {
      ctx.failLine(`no .html files under ${DIST} — build it first: make site-build`);
      return '';
    }

    const bandMax = readBandMax(ctx);

    const compounds = styles.flatMap((s) => focusVisibleCompounds(fs.readFileSync(s, 'utf8')));

    let allowed = 0;
    let banded = 0;
    let highest: { ratio: number; page: string } | null = null;
    for (const page of pages) {
      const rel = `${DIST}/${path.relative(dist, page).split(path.sep).join('/')}`;
      const html = fs.readFileSync(page, 'utf8');
      for (const finding of pageFindings(html)) ctx.fail(rel, finding);

      for (const control of unringedControls(tags(markupOnly(html)), compounds)) {
        ctx.fail(
          rel,
          `${control} is reached by no :focus-visible selector, so a keyboard reader loses the place. ` +
            'Use the control of the kit, or give the control a ring in the stylesheet of its component',
        );
      }

      const waiver = CHROME_ALLOWLIST.get(path.relative(dist, page).split(path.sep).join('/'));
      if (waiver !== undefined) allowed += 1;
      const ratio = chromeRatio(html);
      if (waiver === undefined && (highest === null || ratio > highest.ratio)) highest = { ratio, page: rel };
      const said = chromeLine(ratio, waiver !== undefined, CHROME_BAND);
      if (said?.kind === 'fail') ctx.fail(rel, said.text);
      else if (said !== null) {
        if (said.kind === 'band') banded += 1;
        ctx.note(`${rel}: ${said.text}`);
      }
    }

    if (bandMax !== null && banded > bandMax) {
      ctx.fail(
        BAND_FILE,
        `${banded} page(s) sit in the chrome warning band, above the ${bandMax} the ratchet allows — ` +
          'trim the chrome of the pages noted above, or restructure them',
      );
    } else if (bandMax !== null && banded < bandMax) {
      ctx.note(`${BAND_FILE}: only ${banded} page(s) sit in the warning band — lower bandMax from ${bandMax} to ${banded}`);
    }
    const band = bandText(CHROME_BAND, banded);
    return (
      `[site-accessibility] ${pages.length} page(s): lang set, one h1 first, a skip link first, aria references resolve, ` +
      'options in listboxes, images with alt, every graphic named or hidden, every control ringed ' +
      `(${compounds.length} :focus-visible selector(s)); chrome within ${pct(CHROME_MAX)} ` +
      `(${highestText(highest)}; ${allowed} allowlisted; ${band})`
    );
  },
};

main(spec, import.meta.url);
