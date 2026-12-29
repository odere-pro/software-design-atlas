import path from 'node:path';

import type { PhrasingContent } from 'mdast';

import { splitTrailingSuffix } from './kb-attrs.js';

export const AUTOLINK_BREAK = '<!-- -->';

const URL_LITERAL = /(https?:\/\/|www(?=\.))([-.\w]+)([^ \t\r\n]*)/giu;
const EMAIL_LITERAL = /(?<=^|\s|\p{P}|\p{S})([-.\w+]+)@([-\w]+(?:\.[-\w]+)+)/gu;
const PREVIOUS_OK = /^(?:|\s|\p{P}|\p{S})$/u;

function isCorrectDomain(domain: string): boolean {
  const parts = domain.split('.');
  if (parts.length < 2) return false;
  for (const part of [parts[parts.length - 1], parts[parts.length - 2]]) {
    if (part !== undefined && part !== '' && (part.includes('_') || !/[a-zA-Z\d]/.test(part))) return false;
  }
  return true;
}

export function autolinkBreaks(text: string): number[] {
  const at = new Set<number>();
  for (const m of text.matchAll(URL_LITERAL)) {
    if (!PREVIOUS_OK.test(text[m.index - 1] ?? '')) continue;
    const protocol = m[1] as string;
    const www = protocol.toLowerCase() === 'www';
    if (!isCorrectDomain(www ? protocol + (m[2] as string) : (m[2] as string))) continue;
    at.add(m.index + (www ? 3 : protocol.indexOf(':')));
  }
  for (const m of text.matchAll(EMAIL_LITERAL)) {
    if (text[m.index - 1] === '/') continue;
    at.add(m.index + (m[1] as string).length);
  }
  return [...at].sort((a, b) => a - b);
}

export function escapeMdText(text: string, lineStart = false): string {
  const breaks = new Set(autolinkBreaks(text));
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    const next = text[i + 1] ?? '';
    if (breaks.has(i)) out += AUTOLINK_BREAK;
    if ('\\`*_[]~|'.includes(c)) out += `\\${c}`;
    else if (c === '<' && /[A-Za-z/!?]/.test(next)) out += '\\<';
    else if (c === '&' && /^&#?[A-Za-z0-9]+;/.test(text.slice(i))) out += '\\&';
    else if (c === '\u00a0') out += '&nbsp;';
    else out += c;
  }
  return lineStart ? escapeLineStart(out) : out;
}

export function escapeLineStart(md: string): string {
  if (/^#{1,6}(?:[ \t]|$)/.test(md) || /^>/.test(md) || /^[-+](?:[ \t]|$)/.test(md)) return `\\${md}`;
  if (/^(?:-[ \t]*){3,}$/.test(md) || /^=+[ \t]*$/.test(md) || /^~{3,}/.test(md)) return `\\${md}`;
  return md.replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, '$1\\$2');
}

export function guardTrailingBrace(md: string): string {
  const m = splitTrailingSuffix(md);
  if (m === null) return md;
  const at = md.lastIndexOf('{');
  return `${md.slice(0, at)}\\${md.slice(at)}`;
}

export function relativeMd(fromSource: string, toSource: string): string {
  const rel = path.posix.relative(path.posix.dirname(fromSource), toSource);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

const META_CODE = /(?<!`)(`+)(?!`)([^]*?[^`])\1(?!`)/g;

export function metaInline(text: string): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let last = 0;
  for (const m of text.matchAll(META_CODE)) {
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push({ type: 'inlineCode', value: (m[2] as string).replace(/^ (.*) $/, '$1') });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}
