import { globToRegExp } from './glob.js';

export const LAYER = 'AGENTS.md';
export const OPEN_ITEMS = 'TODO.md';
export const POINTER = 'CLAUDE.md';
export const POINTER_BODY = '@AGENTS.md';
export const SETTINGS = 'devkit.toml';

const CONTEXT_FILES: ReadonlySet<string> = new Set([LAYER, OPEN_ITEMS, POINTER]);

export const isContextFile = (file: string): boolean => CONTEXT_FILES.has(file.slice(file.lastIndexOf('/') + 1));

export interface Devkit {
  readonly rootLines: number;
  readonly folderLines: number;
  readonly roots: readonly string[];
  readonly code: readonly string[];
}

const LISTS = ['roots', 'code'] as const;
const LIMITS = ['max_root_lines', 'max_folder_lines'] as const;

function listOf(text: string, key: string): string[] | null {
  const raw = new RegExp(`^${key} = (\\[.*\\])$`, 'm').exec(text)?.[1];
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null;
  } catch {
    return null;
  }
}

const limitOf = (text: string, key: string): number | null => {
  const raw = new RegExp(`^${key} = (\\d+)$`, 'm').exec(text)?.[1];
  return raw === undefined ? null : Number(raw);
};

export function readDevkit(text: string): Devkit | { readonly missing: readonly string[] } {
  const [roots, code] = LISTS.map((k) => listOf(text, k));
  const [rootLines, folderLines] = LIMITS.map((k) => limitOf(text, k));
  if (roots && code && rootLines && folderLines) return { roots, code, rootLines, folderLines };
  const absent = (value: unknown): boolean => value === null || value === undefined || value === 0;
  return {
    missing: [
      ...LISTS.filter((_, i) => absent([roots, code][i])),
      ...LIMITS.filter((_, i) => absent([rootLines, folderLines][i])),
    ],
  };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})[ \t]/;

export function outsideFences(text: string): string {
  let open: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const m = FENCE.exec(line);
      if (open === null) {
        if (m === null) return line;
        open = m[1] as string;
        return '';
      }
      const run = m?.[1];
      if (run !== undefined && run[0] === open[0] && run.length >= open.length && line.trim() === run) open = null;
      return '';
    })
    .join('\n');
}

export function headingFilled(prose: string, re: RegExp): boolean | null {
  const lines = prose.split('\n');
  let found = false;
  for (const [i, line] of lines.entries()) {
    if (!re.test(line)) continue;
    found = true;
    const level = (HEADING.exec(line)?.[1] as string).length;
    const rest = lines.slice(i + 1);
    const end = rest.findIndex((l) => (HEADING.exec(l)?.[1]?.length ?? 7) <= level);
    const body = (end === -1 ? rest : rest.slice(0, end)).join('\n');
    if (body.replace(/<!--[\s\S]*?-->/g, '').trim() !== '') return true;
  }
  return found ? false : null;
}

const KEYS = ['description', 'tags', 'timestamp'];
const DESCRIPTION = /^"[^"\\]{0,199}\."$/;
const TAGS = /^\[[^[\],\s]+(, [^[\],\s]+){0,4}\]$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function splitFront(text: string): { fields: [string, string][]; body: string } | null {
  const lines = text.split('\n');
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end === -1) return null;
  const fields = lines.slice(1, end).map((l): [string, string] => {
    const colon = l.indexOf(':');
    return colon === -1 ? [l, ''] : [l.slice(0, colon), l.slice(colon + 1).trim()];
  });
  return { fields, body: lines.slice(end + 1).join('\n') };
}

export function frontProblems(text: string, kind: 'agents' | 'todo'): string[] {
  const front = splitFront(text);
  if (front === null) return ['no front matter block, or line 1 is not ---'];
  if (front.fields.map(([k]) => k).join() !== KEYS.join()) {
    return ['the front matter keys are not description, tags and timestamp in this order'];
  }
  const [description, tags, timestamp] = front.fields.map(([, v]) => v) as [string, string, string];
  const out: string[] = [];
  if (!DESCRIPTION.test(description)) out.push('the description is not one quoted sentence of at most 200 characters that ends with a period');
  if (!TAGS.test(tags)) out.push('the tags line is not 1 to 5 tags in the form [a, b]');
  else if (!new RegExp(`^\\[${kind}[,\\]]`).test(tags)) out.push(`the first tag is not ${kind}`);
  if (!TIMESTAMP.test(timestamp)) out.push('the timestamp is not a UTC time in the form YYYY-MM-DDTHH:MM:SSZ');
  return out;
}

const bodyLines = (text: string): string[] => outsideFences(splitFront(text)?.body ?? text).split('\n').map((l) => l.trim());

const firstHeading = (lines: readonly string[]): string | undefined => lines.find((l) => l.startsWith('# '));

export function agentsProblems(text: string, name: string): string[] {
  const lines = bodyLines(text);
  const out = frontProblems(text, 'agents');
  if (firstHeading(lines) !== `# ${name}`) out.push(`the first heading is not "# ${name}"`);
  if (!lines.some((l) => l.startsWith('**Bottom line:**'))) out.push('no line starts with **Bottom line:**');
  for (const h of ['Why', 'How']) {
    const filled = headingFilled(lines.join('\n'), new RegExp(`^## ${h}$`));
    if (filled === null) out.push(`no "## ${h}" heading`);
    if (filled === false) out.push(`the "## ${h}" heading is empty`);
  }
  return out;
}

const cells = (row: string): string[] =>
  row
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

const isRule = (row: string): boolean => /^\|(\s*:?-+:?\s*\|)+$/.test(row);

export function tableUnder(lines: readonly string[], head: readonly string[]): string[][] | null {
  const at = lines.findIndex((l) => l.startsWith('|') && cells(l).slice(0, head.length).join('|') === head.join('|'));
  if (at === -1) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => !l.startsWith('|'));
  return (end === -1 ? rest : rest.slice(0, end)).filter((l) => !isRule(l)).map(cells);
}

export const TODO_HEAD = ['Item', 'Why it is open', 'Who decides'] as const;
const TODO_LINE = /^\*\*Bottom line:\*\* (\d+) open items?\. Remove an item when it is done\.$/;

export function todoProblems(text: string, name: string): string[] {
  const lines = bodyLines(text);
  const out = frontProblems(text, 'todo');
  if (firstHeading(lines) !== `# TODO: ${name}`) out.push(`the first heading is not "# TODO: ${name}"`);
  const count = lines.map((l) => TODO_LINE.exec(l)?.[1]).find((n) => n !== undefined);
  if (count === undefined) out.push('no line "**Bottom line:** N open items. Remove an item when it is done."');
  const rows = lines.includes(`| ${TODO_HEAD.join(' | ')} |`) ? (tableUnder(lines, TODO_HEAD) ?? []) : null;
  if (rows === null) return [...out, `no table with the head | ${TODO_HEAD.join(' | ')} |`];
  rows.forEach((row, i) => {
    if (row.length !== 3 || row.includes('')) out.push(`table row ${i + 1} does not fill the three columns`);
  });
  if (count !== undefined && Number(count) !== rows.length) out.push(`the bottom line says ${count} open items, the table has ${rows.length}`);
  return out;
}

const ticked = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => (m[1] as string).replace(/\/$/, ''));

const LEVELS = 'L0 L1 L2 L3 L4';

export function levelProblems(text: string, there: (glob: string) => boolean): string[] {
  const lines = bodyLines(text);
  const at = lines.findIndex((l) => /^#{1,6} Context layers$/.test(l));
  const head = at === -1 ? undefined : lines.slice(at).find((l) => l.startsWith('|'));
  if (head === undefined) return ['no "Context layers" heading with a layer table'];
  const columns = cells(head);
  const rows = tableUnder(lines.slice(at), columns) as string[][];
  if (rows.map((r) => r[0]).join(' ') !== LEVELS) return ['the layer table rows are not L0, L1, L2, L3 and L4 in this order'];
  const where = columns.indexOf('Where');
  if (where === -1) return ['the layer table has no Where column'];
  return rows
    .flatMap((r) => ticked(r[where] ?? ''))
    .filter((p) => /^[\w.*/-]+$/.test(p) && /[./]/.test(p) && !there(p))
    .map((p) => `the Where path ${p} does not exist`);
}

export function coverProblems(what: string, names: readonly string[], present: readonly string[], rows: readonly string[][]): string[] {
  const listed = rows.flatMap((r) => ticked(r[0] ?? ''));
  const tests = listed.map((glob): [string, RegExp] => [glob, globToRegExp(glob)]);
  return [
    ...names.filter((n) => !tests.some(([, re]) => re.test(n))).map((n) => `${n} has no row in the ${what}`),
    ...tests.filter(([, re]) => !present.some((n) => re.test(n))).map(([glob]) => `the ${what} names ${glob}, which does not exist`),
  ];
}

export const FILE_HEAD = ['File', 'What it holds'] as const;
export const MAP_HEAD = ['Feature', 'What it does', 'Imports'] as const;

export function indexProblems(text: string, kind: 'file table' | 'feature map', names: readonly string[], present = names): string[] {
  const head = kind === 'file table' ? FILE_HEAD : MAP_HEAD;
  const rows = tableUnder(bodyLines(text), head);
  if (rows === null) return names.length === 0 ? [] : [`no ${kind} with the head | ${head.join(' | ')} |`];
  return coverProblems(kind, names, present, rows);
}
