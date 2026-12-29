export const REGION = 'data-kb-region';

export interface Attr {
  readonly name: string;
  readonly value: string | null;
}

export interface Tag {
  readonly name: string;
  readonly closing: boolean;
  readonly selfClosing: boolean;
  readonly start: number;
  readonly end: number;
  readonly source: string;
}

export const VOID = new Set([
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

const RAW_TEXT = new Set(['script', 'style', 'textarea']);

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function parseAttrs(source: string): Attr[] {
  const out: Attr[] = [];
  for (const m of source.matchAll(ATTR)) {
    const value = m[2] ?? m[3] ?? m[4];
    out.push({ name: (m[1] as string).toLowerCase(), value: value === undefined ? null : value });
  }
  return out;
}

export function attrValue(attrs: readonly Attr[], name: string): string | undefined {
  const a = attrs.find((x) => x.name === name);
  return a === undefined ? undefined : (a.value ?? '');
}

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;

export interface Comment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export function* tokens(html: string): Generator<Tag | Comment> {
  const re = new RegExp(TOKEN.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[2] === undefined) {
      const body = m[0].replace(/^<!--/, '').replace(/-->$/, '');
      yield { start: m.index, end: m.index + m[0].length, text: body };
      continue;
    }
    const name = m[2].toLowerCase();
    const source = m[3] as string;
    const closing = m[1] === '/';
    const tag: Tag = {
      name,
      closing,
      selfClosing: !closing && /\/\s*$/.test(source),
      start: m.index,
      end: m.index + m[0].length,
      source,
    };
    yield tag;
    if (!closing && RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'gi');
      close.lastIndex = tag.end;
      const c = close.exec(html);
      re.lastIndex = c === null ? html.length : c.index;
    }
  }
}

const isTag = (t: Tag | Comment): t is Tag => 'name' in t;

export function* tags(html: string): Generator<Tag> {
  for (const t of tokens(html)) if (isTag(t)) yield t;
}

export function* comments(html: string): Generator<Comment> {
  for (const t of tokens(html)) if (!isTag(t)) yield t;
}

export interface Span {
  readonly start: number;
  readonly innerStart: number;
  readonly innerEnd: number;
  readonly end: number;
  readonly closed: boolean;
}

export function elements(html: string, keep: (name: string, attrs: readonly Attr[]) => boolean): Span[] {
  const all = [...tags(html)];
  const out: Span[] = [];
  all.forEach((t, i) => {
    if (t.closing || !keep(t.name, parseAttrs(t.source))) return;
    if (t.selfClosing || VOID.has(t.name)) {
      out.push({ start: t.start, innerStart: t.end, innerEnd: t.end, end: t.end, closed: true });
      return;
    }
    let depth = 0;
    for (let j = i; j < all.length; j += 1) {
      const u = all[j] as Tag;
      if (u.name !== t.name || u.selfClosing) continue;
      depth += u.closing ? -1 : 1;
      if (depth === 0) {
        out.push({ start: t.start, innerStart: t.end, innerEnd: u.start, end: u.end, closed: true });
        return;
      }
    }
    out.push({ start: t.start, innerStart: t.end, innerEnd: html.length, end: html.length, closed: false });
  });
  return out;
}

export function regions(html: string): Span[] {
  return elements(html, (_name, attrs) => attrs.some((a) => a.name === REGION));
}

export function knowledgeRegion(html: string): [number, number] | null {
  const found = regions(html);
  if (found.length !== 1) return null;
  const r = found[0] as Span;
  return r.closed ? [r.innerStart, r.innerEnd] : null;
}

export function metas(html: string): Attr[][] {
  const out: Attr[][] = [];
  for (const t of tags(html)) if (!t.closing && t.name === 'meta') out.push(parseAttrs(t.source));
  return out;
}

export function metaCount(html: string, name: string): number {
  return metas(html).filter((a) => attrValue(a, 'name') === name).length;
}

export function metaContent(html: string, name: string): string | null {
  const found = metas(html).find((a) => attrValue(a, 'name') === name);
  return found === undefined ? null : decode(attrValue(found, 'content') ?? '');
}

export function metaContents(html: string, name: string): string[] {
  return metas(html)
    .filter((a) => attrValue(a, 'name') === name)
    .map((a) => decode(attrValue(a, 'content') ?? ''))
    .filter((v) => v !== '');
}

export function jsonLdBlocks(html: string): string[] {
  const out: string[] = [];
  for (const t of tags(html)) {
    if (t.closing || t.name !== 'script') continue;
    if (attrValue(parseAttrs(t.source), 'type') !== 'application/ld+json') continue;
    const close = html.toLowerCase().indexOf('</script', t.end);
    out.push(html.slice(t.end, close < 0 ? html.length : close));
  }
  return out;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
};

export function decode(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all: string, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? all : named;
  });
}

export function stripTags(html: string): string {
  const parts: string[] = [];
  let last = 0;
  for (const t of tags(html)) {
    parts.push(html.slice(last, t.start).replace(/<!--[\s\S]*?(?:-->|$)/g, ' '), ' ');
    last = t.end;
    if (!t.closing && (t.name === 'script' || t.name === 'style')) {
      const close = html.toLowerCase().indexOf(`</${t.name}`, t.end);
      last = close < 0 ? html.length : close;
    }
  }
  parts.push(html.slice(last).replace(/<!--[\s\S]*?(?:-->|$)/g, ' '));
  return decode(parts.join(''))
    .replace(/[ \t\n\r\f]+/g, ' ')
    .replace(/^ | $/g, '');
}
