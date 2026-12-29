import { jsonLines, pointer, readDataJson } from '../lib/data-json.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';
import { type STATUSES } from '../lib/page-block.js';
import { pageFacts, structureRows, type StructureRows } from '../lib/page-refs.js';

export const LEARNING_PATHS = 'docs/data/learning-paths.json';
export const STRUCTURE = 'docs/data/site-structure.json';

export const FILE_KEYS = ['version', 'updated', 'note', 'profiles', 'notes'];
export const PROFILE_KEYS = ['id', 'label', 'stages'];
export const NOTE_KEYS = ['role', 'tour', 'fluency', 'heading'];
export const NOTE_TEXT = ['role', 'tour', 'fluency'];
export const SHOWN = 5;
export const DRAFT: (typeof STATUSES)[number] = 'draft';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

export function producedRoutes(structure: unknown): Map<string, string> | null {
  const areas = isObj(structure) ? structure['areas'] : undefined;
  if (!Array.isArray(areas)) return null;
  const out = new Map<string, string>([['/', '']]);
  for (const area of areas as unknown[]) {
    const rows = isObj(area) && Array.isArray(area['pages']) ? (area['pages'] as unknown[]) : [];
    for (const row of rows) {
      if (isObj(row) && isText(row['route'])) out.set(row['route'], isText(row['slug']) ? row['slug'] : '');
    }
  }
  return out;
}

const bare = (route: string): string => `/${route.replace(/^\/+|\/+$/g, '').replace(/\.html$/, '')}`;

export function nearMiss(stage: string, routes: Iterable<string>): string | undefined {
  for (const r of routes) if (r !== '/' && bare(r) === bare(stage)) return r;
  return undefined;
}

export const spec: GateSpec = {
  name: 'learning-paths',
  usage: 'usage: check-learning-paths   (takes no arguments: the file is always read whole)',
  run(ctx: GateContext): string {
    const lp = readDataJson(ctx, LEARNING_PATHS);
    if (lp === 'missing') return `[learning-paths] no ${LEARNING_PATHS}: no stage to check`;
    const structure = readDataJson(ctx, STRUCTURE);
    if (structure === 'missing') ctx.fail(STRUCTURE, 'is missing — every stage is checked against the routes it produces');
    if (typeof lp === 'string' || typeof structure === 'string') return '';

    const routes = producedRoutes(structure.value);
    if (routes === null) ctx.fail(STRUCTURE, 'has no areas list, so it produces no route');
    if (!isObj(lp.value)) ctx.fail(LEARNING_PATHS, 'is not a JSON object');
    if (routes === null || !isObj(lp.value)) return '';

    const file = lp.value;
    const lines = jsonLines(lp.text);
    const at = (...seg: (string | number)[]): number | undefined => lines.get(pointer(...seg));
    const fail = (what: string, line: number | undefined): void => ctx.fail(LEARNING_PATHS, what, line);
    for (const k of Object.keys(file)) {
      if (!FILE_KEYS.includes(k)) fail(`unknown key "${k}" — the file holds ${FILE_KEYS.join(', ')}`, at(k));
    }
    const profiles = file['profiles'];
    if (!Array.isArray(profiles)) {
      fail('has no profiles list', at('profiles'));
      return '';
    }

    const slugs = new Set(routes.values());
    const staged = new Map<string, Set<string> | null>();
    const firstLine = new Map<string, number | undefined>();
    const placed: { who: string; stage: string; line: number | undefined }[] = [];
    let stages = 0;

    (profiles as unknown[]).forEach((p, n) => {
      const line = at('profiles', n);
      if (!isObj(p)) {
        fail(`profiles[${n}] is not an object`, line);
        return;
      }
      const id = isText(p['id']) ? p['id'] : `profiles[${n}]`;
      const who = `profile '${id}'`;
      for (const k of Object.keys(p)) {
        if (!PROFILE_KEYS.includes(k)) fail(`${who}: unknown key "${k}" — a profile holds ${PROFILE_KEYS.join(', ')}`, at('profiles', n, k));
      }
      if (!isText(p['id'])) fail(`${who} has no id`, line);
      else if (firstLine.has(id)) fail(`${who} is listed twice — first at line ${String(firstLine.get(id))}`, line);
      else if (!slugs.has(id)) fail(`${who} names no published page — its tour renders on the page with that slug`, at('profiles', n, 'id'));
      if (!firstLine.has(id)) firstLine.set(id, line);
      if (!isText(p['label'])) fail(`${who} has no label`, line);
      const list = p['stages'];
      if (!Array.isArray(list)) {
        fail(`${who} has no stages list`, at('profiles', n, 'stages') ?? line);
        staged.set(id, null);
        return;
      }
      const mine = staged.get(id) ?? new Set<string>();
      staged.set(id, mine);
      (list as unknown[]).forEach((stage, k) => {
        const sLine = at('profiles', n, 'stages', k);
        stages += 1;
        if (typeof stage !== 'string') {
          fail(`${who} stage ${k + 1} is not a route`, sLine);
          return;
        }
        if (mine.has(stage)) fail(`${who} stages ${stage} twice`, sLine);
        mine.add(stage);
        if (routes.has(stage)) {
          placed.push({ who, stage, line: sLine });
          return;
        }
        const meant = nearMiss(stage, routes.keys());
        fail(
          `${who} stage ${stage} is not a route ${STRUCTURE} produces${meant === undefined ? '' : ` — it is spelled ${meant} there`}`,
          sLine,
        );
      });
    });

    const onPath = new Set(placed.map((p) => p.stage));
    const rows = (structureRows(structure.value) as StructureRows).rows.filter((r) => onPath.has(r.route));
    const facts = pageFacts(ctx.root, rows);
    const statusAt = new Map(rows.map((r) => [r.route, facts.get(r.source)?.['status']]));
    for (const p of placed) {
      if (statusAt.get(p.stage) !== DRAFT) continue;
      fail(`${p.who} stages ${p.stage}, whose page declares status ${DRAFT} — a draft sits on no learning path: finish the page, or drop the stage`, p.line);
    }

    const notes = file['notes'] ?? {};
    if (!isObj(notes)) fail('notes is not an object keyed by route', at('notes'));
    let noteCount = 0;
    for (const [route, byProfile] of Object.entries(isObj(notes) ? notes : {})) {
      if (!isObj(byProfile)) {
        fail(`notes[${route}] is not an object keyed by profile id`, at('notes', route));
        continue;
      }
      for (const [id, n] of Object.entries(byProfile)) {
        const line = at('notes', route, id);
        const where = `notes[${route}].${id}`;
        noteCount += 1;
        const mine = staged.get(id);
        if (mine === undefined) fail(`${where} is an orphan — no profile has the id '${id}'`, line);
        else if (mine !== null && !mine.has(route)) fail(`${where} is an orphan — profile '${id}' does not stage ${route}`, line);
        if (!isObj(n)) {
          fail(`${where} is not an object`, line);
          continue;
        }
        for (const k of Object.keys(n)) {
          if (!NOTE_KEYS.includes(k)) fail(`${where}: unknown key "${k}" — a note holds ${NOTE_KEYS.join(', ')}`, at('notes', route, id, k));
        }
        for (const k of NOTE_TEXT) if (typeof n[k] !== 'string') fail(`${where} has no ${k} — write it, "" for none`, line);
        if ('heading' in n && !isText(n['heading'])) fail(`${where} heading is empty — drop the key, or write the heading`, at('notes', route, id, 'heading'));
      }
    }

    const everywhere = new Set([...staged.values()].flatMap((s) => [...(s ?? [])]));
    const unstaged = [...routes.keys()].filter((r) => r !== '/' && !everywhere.has(r));
    if (unstaged.length > 0) {
      const shown = unstaged.slice(0, SHOWN).join(', ');
      const rest = unstaged.length > SHOWN ? ` and ${unstaged.length - SHOWN} more` : '';
      ctx.note(`note: ${unstaged.length} published route(s) on no learning path: ${shown}${rest}`);
    }

    return (
      `[learning-paths] ${profiles.length} profiles stage ${stages} routes, every one produced; ` +
      `${noteCount} notes, none orphaned`
    );
  },
};

main(spec, import.meta.url);
