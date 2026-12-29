import fs from 'node:fs';
import path from 'node:path';

export interface InlineLink {
  readonly target: string;
  readonly label: string;
  readonly image: boolean;
  readonly at: number;
}

export function inlineLinks(text: string): InlineLink[] {
  const out: InlineLink[] = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    let open = -1;
    let depth = 0;
    for (let i = m.index - 1; i >= 0; i -= 1) {
      const c = text[i] as string;
      if (c === '\n' && text[i - 1] === '\n') break;
      if ((c !== '[' && c !== ']') || text[i - 1] === '\\') continue;
      if (c === ']') depth += 1;
      else if (depth > 0) depth -= 1;
      else {
        open = i;
        break;
      }
    }
    out.push({
      target: m[1] as string,
      label: open === -1 ? '' : text.slice(open + 1, m.index),
      image: open > 0 && text[open - 1] === '!',
      at: m.index,
    });
  }
  return out;
}

export function linkTargets(text: string): string[] {
  return inlineLinks(text).map((l) => l.target);
}

export function isExternal(target: string): boolean {
  return (
    target === '' ||
    target.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(target) ||
    /^(?:https?|mailto|tel|data|javascript):/i.test(target)
  );
}

export const LINK_END = /(`+)[^`]*?\1|(\\*)\]\(([^)\s]+)\)/g;

export function mapLinkTargets(md: string, fn: (target: string) => string): string {
  return md.replace(LINK_END, (m: string, _tick: string | undefined, slashes: string | undefined, t: string | undefined) =>
    t === undefined || (slashes as string).length % 2 === 1 ? m : `${slashes as string}](${fn(t)})`,
  );
}

export function splitTarget(target: string): { path: string; fragment: string | null } {
  const hash = target.indexOf('#');
  const before = hash === -1 ? target : target.slice(0, hash);
  return { path: before.split('?')[0] as string, fragment: hash === -1 ? null : target.slice(hash + 1) };
}

export function resolveTarget(fromFile: string, target: string): string | null {
  if (target === '' || target.startsWith('#')) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith('//')) return null;
  const clean = (target.split('#')[0] as string).split('?')[0] as string;
  if (clean === '') return null;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), clean));
}

export function onDiskExactly(root: string): (rel: string) => boolean {
  const listings = new Map<string, ReadonlySet<string> | null>();
  const listing = (dir: string): ReadonlySet<string> | null => {
    let names = listings.get(dir);
    if (names === undefined) {
      try {
        names = new Set(fs.readdirSync(path.join(root, dir)));
      } catch {
        names = null;
      }
      listings.set(dir, names);
    }
    return names;
  };
  return (rel: string): boolean => {
    let dir = '';
    for (const part of path.posix.normalize(rel).split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..' || listing(dir)?.has(part) !== true) return false;
      dir = dir === '' ? part : `${dir}/${part}`;
    }
    return true;
  };
}
