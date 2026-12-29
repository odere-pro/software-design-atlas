import { deriveElements, parseKb, plainText, readKb, type Nodes } from './kb-attrs.js';

export const RUNS_AS_MAX = 5;

const reEscape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function productPattern(names: readonly string[]): RegExp | null {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  return sorted.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9])(${sorted.map(reEscape).join('|')})(?![A-Za-z0-9])`, 'g');
}

export function blockSection(markdown: string, block: string): string | null {
  const lines = markdown.split('\n');
  const meta = `<!--meta block=${block}-->`;
  const at = lines.findIndex((l, i) => l.trim() === meta && /^##[ \t]/.test(lines[i - 1] ?? ''));
  if (at === -1) return null;
  let fence: string | null = null;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === null && open !== undefined) fence = open;
    else if (fence !== null && line.trim().startsWith(fence)) fence = null;
    else if (fence === null && /^#{1,2}[ \t]/.test(line)) {
      end = i;
      break;
    }
  }
  return lines.slice(at - 1, end).join('\n');
}

export function wildNames(markdown: string): string[] {
  const section = blockSection(markdown, 'wild');
  if (section === null) return [];
  const { tree } = parseKb(section);
  const at = tree.children.findIndex((n) => n.type === 'heading' && n.depth === 2 && readKb(n)?.facts?.['block'] === 'wild');
  if (at === -1) return [];
  const out: string[] = [];
  for (const node of tree.children.slice(at + 1)) {
    if (node.type === 'heading' && node.depth <= 2) break;
    if (node.type !== 'list') continue;
    for (const item of node.children) {
      const p = item.children.find((c): c is Extract<Nodes, { type: 'paragraph' }> => c.type === 'paragraph');
      const head = p?.children[0];
      if (head?.type !== 'strong') continue;
      const name = plainText(head).trim();
      if (name !== '') out.push(name);
    }
  }
  return out;
}

export function rowProducts(
  markdown: string,
  rowId: string,
  columns: readonly string[],
  registry: Readonly<Record<string, readonly string[]>>,
): string[] {
  const section = blockSection(markdown, 'mapping');
  if (section === null) return [];
  const row = deriveElements(parseKb(section).tree).find((e) => e.kind === 'row' && e.id === rowId && e.block === 'mapping');
  if (row === undefined) return [];
  const cells = row.text.split(' | ').slice(1);
  const out: string[] = [];
  columns.forEach((provider, i) => {
    const re = productPattern(registry[provider] ?? []);
    if (re === null) return;
    for (const part of (cells[i] ?? '').split(/[;,]/)) {
      const lead = part.trim();
      const m = [...lead.matchAll(re)][0];
      if (m !== undefined && m.index === 0) out.push(m[0]);
    }
  });
  return out;
}

const within = (outer: string, inner: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9])${reEscape(inner.toLowerCase())}(?![A-Za-z0-9])`).test(outer.toLowerCase());

export function repeats(a: string, b: string): boolean {
  return within(a, b) || within(b, a);
}

export function runsAsNames(wild: readonly string[], products: readonly string[], max = RUNS_AS_MAX): string[] {
  const out: string[] = [];
  const add = (name: string | undefined): void => {
    if (name === undefined || out.length >= max) return;
    if (out.some((chosen) => repeats(chosen, name))) return;
    out.push(name);
  };
  for (let i = 0; i < Math.max(wild.length, products.length) && out.length < max; i += 1) {
    add(wild[i]);
    add(products[i]);
  }
  return out;
}
