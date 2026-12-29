import fs from 'node:fs';
import path from 'node:path';

export const RELATIONS = 'docs/data/relations.json';

interface Relation {
  a?: string;
  b?: string;
  note_a?: string;
  note_b?: string;
}

export function plainNote(markdown: string): string {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(^|[\s(])(\*\*|__|\*|_)(\S[^*_]*?)\2(?=$|[\s).,;:!?])/g, '$1$3')
    .replace(/\s+/g, ' ')
    .trim();
}

const keyOf = (from: string, to: string): string => `${from}>${to}`;

export function notesFrom(relations: readonly Relation[]): Map<string, string> {
  const out = new Map<string, string>();
  const put = (
    from: string | undefined,
    to: string | undefined,
    note: string | undefined,
  ): void => {
    if (from === undefined || to === undefined || note === undefined) return;
    const text = plainNote(note);
    if (text !== '' && !out.has(keyOf(from, to))) out.set(keyOf(from, to), text);
  };
  for (const r of relations) {
    put(r.a, r.b, r.note_a);
    put(r.b, r.a, r.note_b);
  }
  return out;
}

const cache = new Map<string, { stamp: number; notes: Map<string, string> }>();

export function loadNotes(root: string): Map<string, string> {
  const file = path.join(root, RELATIONS);
  const stamp = fs.existsSync(file) ? fs.statSync(file).mtimeMs : -1;
  const hit = cache.get(root);
  if (hit !== undefined && hit.stamp === stamp) return hit.notes;
  let relations: Relation[] = [];
  if (stamp !== -1) {
    try {
      relations =
        (JSON.parse(fs.readFileSync(file, 'utf8')) as { relations?: Relation[] }).relations ?? [];
    } catch {
      relations = [];
    }
  }
  const notes = notesFrom(relations);
  cache.set(root, { stamp, notes });
  return notes;
}

export function reasonFor(
  notes: ReadonlyMap<string, string>,
  from: string,
  to: string,
): string | undefined {
  return notes.get(keyOf(from, to));
}
