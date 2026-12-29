import fs from 'node:fs';
import path from 'node:path';

import { Allowlist, readAllowlist } from '../lib/allowlist.js';
import { isContextFile } from '../lib/context-docs.js';
import { gitFiles } from '../lib/exec.js';
import { frontmatterMany, listOf, type FmValue } from '../lib/frontmatter.js';
import { main, UsageError, type GateContext, type GateSpec } from '../lib/gate.js';
import { tupleLiteral, TYPES_FILE } from '../lib/published.js';
import {
  CLASSES,
  COUNTS,
  EXERCISES,
  facetRank,
  FACETS,
  parseTagList,
  TAG_LIST,
  termsOf,
  type PageClass,
  type TagList,
  type Term,
} from '../lib/tags.js';

export const NAME = 'tags';
export const ALLOWLIST = 'docs/data/allow/tags.json';

export const FRONTMATTER_FREE = ['docs/records/'] as const;

const REQUIRED_KEYS = ['id', 'facet', 'definition', 'applies', 'owner'] as const;

export const ID_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function structuralFindings(data: TagList): string[] {
  const out: string[] = [];

  const facetsOk = typeof data.facets === 'object' && data.facets !== null && !Array.isArray(data.facets);
  if (!facetsOk) return ['`facets` is missing or is not an object'];
  if (!Array.isArray(data.terms)) return ['`terms` is missing or is not an array'];

  const facets = Object.keys(data.facets as Record<string, unknown>);
  const expected = FACETS as readonly string[];
  if (facets.length !== expected.length || facets.some((f, i) => f !== expected[i])) {
    out.push(`\`facets\` holds ${facets.join(', ') || 'nothing'} — it maps exactly ${expected.join(', ')}, in that order`);
  }
  const terms = termsOf(data);
  const seen = new Map<string, number>();
  const labels = new Map<string, string[]>();

  terms.forEach((t, i) => {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      out.push(`term #${String(i + 1)} is not an object`);
      return;
    }
    const id = typeof t.id === 'string' ? t.id : `#${String(i + 1)}`;

    for (const k of REQUIRED_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(t, k)) out.push(`term ${id}: missing key "${k}"`);
    }
    if (typeof t.id === 'string') {
      seen.set(t.id, (seen.get(t.id) ?? 0) + 1);
      if (!ID_SHAPE.test(t.id)) out.push(`term ${id}: id is not kebab-case — it has to survive "tags: [a, b]"`);
    }
    if (t.facet !== undefined && (typeof t.facet !== 'string' || !expected.includes(t.facet))) {
      out.push(`term ${id}: unknown facet ${JSON.stringify(t.facet)} (expected one of: ${expected.join(', ')})`);
    }

    const applies = Array.isArray(t.applies) ? (t.applies as unknown[]) : [];
    if (t.applies !== undefined && applies.length === 0) out.push(`term ${id}: applies is empty — a term no page may use`);
    for (const c of applies) {
      if (!(CLASSES as readonly unknown[]).includes(c)) {
        out.push(`term ${id}: applies has ${JSON.stringify(c)} (expected one of: ${CLASSES.join(', ')})`);
      }
    }

    if (t.facet === 'topic') {
      if (typeof t.label !== 'string' || t.label.trim() === '') {
        out.push(`term ${id}: a topic needs a label — it is the heading a hub groups its pages under`);
      } else {
        labels.set(t.label, [...(labels.get(t.label) ?? []), id]);
      }
    } else if (t.label !== undefined) {
      out.push(`term ${id}: only a topic carries a label, and nothing renders this one`);
    }
  });

  for (const [id, n] of sorted(seen)) if (n > 1) out.push(`duplicate id: ${id}`);
  for (const [label, owners] of sorted(labels)) {
    if (owners.length > 1) out.push(`two topics share the heading "${label}": ${owners.join(', ')}`);
  }

  return out;
}

function sorted<V>(m: Map<string, V>): [string, V][] {
  return [...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
}

export interface Lookup {
  facet: Map<string, string>;
  applies: Map<string, string[]>;
}

export function lookupOf(terms: readonly Term[]): Lookup {
  const facet = new Map<string, string>();
  const applies = new Map<string, string[]>();
  for (const t of terms) {
    if (typeof t.id !== 'string') continue;
    if (typeof t.facet === 'string') facet.set(t.id, t.facet);
    applies.set(t.id, (Array.isArray(t.applies) ? t.applies : []).map(String));
  }
  return { facet, applies };
}

export interface TagFinding {
  readonly what: string;
  readonly facet: boolean;
}

export function tagFindings(value: FmValue | undefined, cls: PageClass, lookup: Lookup): TagFinding[] {
  const plain = (what: string): TagFinding => ({ what, facet: false });
  if (value === undefined) return [plain(`missing required key: tags — ${cls === 'page' ? 'a page' : 'an exercise'} carries them`)];

  const tags = listOf(value);
  if (tags === null) {
    return [
      plain(
        'tags is not an inline list — write `tags: [a, b]`. The frontmatter door returns a block list as an empty string, so every tag on this page is dropped',
      ),
    ];
  }

  const out: TagFinding[] = [];
  const { min, max } = COUNTS[cls];
  if (tags.length < min || tags.length > max) out.push(plain(`${String(tags.length)} tags — ${cls === 'page' ? 'a page' : 'an exercise'} carries ${String(min)}-${String(max)}`));

  const dupes = tags.filter((t, i) => tags.indexOf(t) !== i);
  for (const t of new Set(dupes)) out.push(plain(`tag "${t}" is written twice`));

  for (const t of tags) {
    if (!lookup.facet.has(t)) {
      out.push(plain(`unknown tag "${t}" — every value is a term in ${TAG_LIST}`));
      continue;
    }
    if (!(lookup.applies.get(t) ?? []).includes(cls)) {
      out.push(plain(`tag "${t}" does not apply to ${cls === 'page' ? 'a page' : 'an exercise'} — widen its applies or pick another`));
    }
  }

  const known = tags.filter((t) => lookup.facet.has(t));
  const ranks = known.map((t) => facetRank(lookup.facet.get(t)));
  for (let i = 1; i < ranks.length; i += 1) {
    if ((ranks[i] as number) < (ranks[i - 1] as number)) {
      out.push({ what: `tags are out of facet order at "${known[i] as string}" — topics first, then skills, then languages`, facet: true });
      break;
    }
  }

  const topics = known.filter((t) => lookup.facet.get(t) === 'topic');
  if (topics.length === 0) {
    out.push({ what: 'no topic tag — what the page is about is the one tag it must carry, written first', facet: true });
  } else if (cls === 'page' && topics.length > 1) {
    out.push({
      what: `${String(topics.length)} topic tags (${topics.join(', ')}) — a page has one, and it decides which hub group the page joins`,
      facet: true,
    });
  }

  return out;
}

export function scanSet(root: string): string[] {
  return gitFiles(root, ['docs/*.md', 'docs/**/*.md']).filter(
    (f) => !isContextFile(f) && !FRONTMATTER_FREE.some((r) => f.startsWith(r)),
  );
}

export function checkTuple(ctx: GateContext, terms: readonly Term[]): void {
  const abs = path.join(ctx.root, TYPES_FILE);
  if (!fs.existsSync(abs)) {
    ctx.fail(TYPES_FILE, 'missing — TAGS here is the flat tuple the site\'s content schema (site/src/content.config.ts) builds its tag enum from');
    return;
  }
  const declared = tupleLiteral(fs.readFileSync(abs, 'utf8'), 'TAGS');
  if (declared === null) {
    ctx.fail(
      TYPES_FILE,
      'no `const TAGS = [...]` holding only quoted ids — the declaration this gate reads has been reshaped, so the tuple is no longer being checked at all',
    );
    return;
  }
  const { facet } = lookupOf(terms);
  const ids = terms.filter((t) => typeof t.id === 'string').map((t) => t.id as string);
  for (const id of ids) if (!declared.includes(id)) ctx.fail(TYPES_FILE, `TAGS is missing "${id}", a term in ${TAG_LIST}`);
  for (const value of declared) {
    if (!ids.includes(value)) ctx.fail(TYPES_FILE, `TAGS lists "${value}", which is not a term in ${TAG_LIST}`);
  }
  for (const v of new Set(declared.filter((d, i) => declared.indexOf(d) !== i))) {
    ctx.fail(TYPES_FILE, `TAGS lists "${v}" more than once — it holds each id once, as many members as ${TAG_LIST} has terms (${String(ids.length)})`);
  }
  const known = declared.filter((v) => facet.has(v));
  for (let i = 1; i < known.length; i += 1) {
    if (facetRank(facet.get(known[i] as string)) < facetRank(facet.get(known[i - 1] as string))) {
      ctx.fail(TYPES_FILE, `TAGS runs out of facet order at "${known[i] as string}" — topics first, then skills, then languages, as ${TAG_LIST} files them`);
      break;
    }
  }
}

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-tags [file…]   (no files: every page under docs/. --fix is exit 2 — a tag is a decision)',
  positional: true,
  run(ctx: GateContext): string {
    const src = path.join(ctx.root, TAG_LIST);
    if (!fs.existsSync(src)) {
      ctx.fail(TAG_LIST, 'is missing — it is the one list of tags every page is held to');
      return '';
    }
    const data = parseTagList(fs.readFileSync(src, 'utf8'));
    if (data === null) {
      ctx.fail(TAG_LIST, 'is not a JSON object');
      return '';
    }

    const structural = structuralFindings(data);
    for (const finding of structural) ctx.fail(TAG_LIST, finding);
    if (structural.length > 0) return '';

    const terms = termsOf(data);
    const lookup = lookupOf(terms);
    checkTuple(ctx, terms);

    const all = scanSet(ctx.root);
    if (all.length === 0) {
      ctx.fail(TAG_LIST, 'no page under docs/ is tagged from it — the scan set is wrong');
      return '';
    }

    const named = ctx.args.map((f) => f.replace(/^\.\//, ''));
    const dataFiles = new Set([TAG_LIST, TYPES_FILE, ALLOWLIST]);
    const known = new Set(all);
    const dropped = (f: string): boolean =>
      dataFiles.has(f) ||
      (f.startsWith('docs/') && f.endsWith('.md') && !known.has(f) && (isContextFile(f) || FRONTMATTER_FREE.some((r) => f.startsWith(r)) || !fs.existsSync(path.join(ctx.root, f))));
    const namedPages = named.filter((f) => !dropped(f));
    const strays = namedPages.filter((f) => !known.has(f));
    if (strays.length > 0) throw new UsageError(`not a page this gate governs: ${strays.join(', ')}`);
    const whole = named.length === 0 || named.some((f) => dataFiles.has(f));
    const files = whole ? all : namedPages;

    const allowed = readAllowlist(ctx, ALLOWLIST, {
      missing: 'it excuses the facet findings of the pages a retag has not reached yet, and ships empty',
      emptyReason: 'has an empty reason — say which retag is pending and who lands it',
    });
    const allow = new Allowlist(allowed ?? []);

    const fm = frontmatterMany(ctx.root, files, { lists: true });
    const used = new Set<string>();
    let pages = 0;
    let exercises = 0;
    let excused = 0;

    for (const f of files) {
      const meta = fm.get(f) as Record<string, FmValue>;
      const exercise = f.startsWith(EXERCISES);
      if (exercise && meta['type'] !== 'exercise') continue;
      const cls: PageClass = exercise ? 'exercise' : 'page';
      if (exercise) exercises += 1;
      else pages += 1;

      for (const finding of tagFindings(meta['tags'], cls, lookup)) {
        if (finding.facet && allow.excuses(f)) {
          excused += 1;
          continue;
        }
        ctx.fail(f, finding.what);
      }
      for (const t of listOf(meta['tags']) ?? []) used.add(t);
    }

    if (whole) {
      for (const t of terms) {
        if (typeof t.id === 'string' && !used.has(t.id)) ctx.fail(TAG_LIST, `term "${t.id}" is used by no page — a dead member`);
      }
      if (allowed !== null) {
        for (const e of allow.unused()) ctx.fail(ALLOWLIST, `entry "${e.name}" excuses nothing — its pages carry one topic in facet order now; delete it`);
      }
    }

    const pending = excused > 0 ? `, ${String(excused)} facet findings excused by ${ALLOWLIST}` : '';
    return `[${NAME}] OK — ${String(pages)} pages, ${String(exercises)} exercises, ${String(terms.length)} terms${pending}`;
  },
};

main(spec, import.meta.url);
