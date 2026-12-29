import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { serialize } from '../lib/kb-record.js';
import { relationGroups } from '../lib/render-relations.js';
import { readTagLabels } from '../lib/search-tree.js';

import type { HitDoc, HybridLane, Lane, Ranked } from '../rag/lane.js';

import { parseArgs, type Args } from './args.js';
import { Corpus, KbError, KbUsageError, KIND_SEQ, rootFrom, type Page } from './corpus.js';
import { today } from './data.js';
import {
  clickTargets,
  examplesItems,
  explainItems,
  mdPlain,
  productionItems,
  proseLinks,
  usecasesItems,
  wildItems,
  type PageDoc,
} from './page.js';
import {
  argProblem,
  BRIEF_MATCHES,
  clip,
  FIND_LIMIT,
  hitOf,
  opOf,
  pageText,
  publishedOps,
  type Caller,
  type FindEnvelope,
  type Op,
  type OpArg,
  type OpName,
  type SupersetName,
} from './ops.js';
import { indexBody, loadSynonyms, proseParts, rank, type Body, type CatalogNode, type Scored } from './rank.js';
import { graphOf, recordOf, resolveLine, resolveRefs, type Relation } from './record.js';
import { blockText } from './render.js';
import { quickFacts } from './scan.js';
import { CLI_COMMANDS, flagName, flagsOf, helpText, RETIRED, specText, USAGE_HEADER, usageLine, usageText } from './spec.js';
import { findingText, validateFindings } from './validate.js';
import { WRITE } from './write.js';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

const json = (v: unknown): string => JSON.stringify(v, null, 2);

export class Session {
  readonly corpus: Corpus;
  readonly args: Args;
  readonly env: NodeJS.ProcessEnv;
  readonly lane: HybridLane | null;
  readonly caller: Caller | null;

  constructor(corpus: Corpus, args: Args, env: NodeJS.ProcessEnv = {}, lane: HybridLane | null = null, caller: Caller | null = null) {
    this.corpus = corpus;
    this.args = args;
    this.env = env;
    this.lane = lane;
    this.caller = caller;
  }

  doc(slug: string): PageDoc {
    return this.corpus.doc(slug);
  }

  blocks(page: Page): Record<string, string> {
    const doc = this.doc(page.slug);
    const out: Record<string, string> = {};
    for (const b of doc.blocks) {
      const text = blockText(doc, b, {
        diagrams: this.args.flag('diagrams'),
        slugOf: (url) => this.corpus.linkTarget(page.source, url)?.slug ?? null,
      });
      out[b.name] = text;
    }
    return out;
  }

  relations(slug: string): Relation[] {
    const { verbs, relOrder } = this.corpus.model;
    return this.corpus.cached(`relations:${slug}`, () =>
      relationGroups(slug, this.corpus.relations, verbs, relOrder).flatMap((g) =>
        g.sides.map((s) => ({ type: s.verb, verb: s.verb, to: s.to, label: (verbs[s.verb] as { label: string }).label, note: mdPlain(s.note) })),
      ),
    );
  }

  catalogNode(page: Page): CatalogNode {
    const m = this.corpus.meta(page.slug);
    const facts = this.corpus.cached(`facts:${page.slug}`, () => quickFacts(this.corpus.text(page.slug)));
    return {
      id: page.slug,
      name: m.title,
      kind: page.kind,
      band: page.band,
      essence: m.essence,
      path: page.path,
      ...(m.favourite ? { favourite: true as const } : {}),
      ...(m.aliases.length > 0 ? { aliases: m.aliases } : {}),
      ...(m.tags.length > 0 ? { tags: m.tags } : {}),
      ...(m.solves.length > 0 ? { solves: m.solves } : {}),
      ...(facts.hasExample ? { hasExample: true as const } : {}),
      ...(facts.hasExplain ? { hasExplain: true as const } : {}),
    };
  }

  candidates(): CatalogNode[] {
    const tag = this.args.opt('tag');
    const band = this.args.opt('band');
    const kind = this.args.opt('kind');
    const nodes = this.corpus.listing.map((p) => this.catalogNode(p));
    const known = (what: string, given: string | null, values: readonly string[]): void => {
      if (given !== null && !values.includes(given)) throw new KbError(`unknown ${what}: ${given}\nthe ${what}s are: ${values.join(', ')}`);
    };
    known('kind', kind, KIND_SEQ);
    known('band', band, [...new Set(nodes.map((n) => n.band))]);
    known('tag', tag, [...new Set(nodes.flatMap((n) => n.tags ?? []))].sort());
    return nodes.filter((n) => (tag === null || (n.tags ?? []).includes(tag)) && (band === null || n.band === band) && (kind === null || n.kind === kind));
  }

  body(n: CatalogNode): Body {
    return this.corpus.cached(`body:${n.id}`, () =>
      indexBody(this.corpus.derived(n.id, 'prose', () => proseParts(this.doc(n.id)))),
    );
  }

  async search(q: string, nodes: readonly CatalogNode[], limit: number): Promise<Scored[]> {
    const syn = await this.corpus.cached('synonyms', () => loadSynonyms(this.corpus.root));
    const tagLabels = this.corpus.cached('tagLabels', () => readTagLabels(this.corpus.root));
    return rank({ nodes, q, syn, bodyOf: (n) => this.body(n), categoriesOf: (n) => this.corpus.need(n.id).categories, asksOf: (n) => this.corpus.meta(n.id).asks, tagLabels, limit });
  }

  mentions(page: Page): string[] {
    return this.corpus.mentions(page.slug);
  }
}

function printRelations(io: Io, rels: readonly Relation[]): void {
  const byType = new Map<string, Relation[]>();
  for (const r of rels) byType.set(r.label, [...(byType.get(r.label) ?? []), r]);
  for (const [label, list] of byType) {
    io.out(`${label}:`);
    for (const r of list) io.out(`  ${r.to}${r.note === '' ? '' : ` — ${r.note}`}`);
  }
}

function printMatches(io: Io, scored: readonly Pick<Scored, 'n' | 'why'>[]): void {
  for (const { n, why } of scored) {
    io.out(`${n.id}  (${n.kind}/${n.band})  — ${n.essence}`);
    if (why !== null) io.out(`    ↳ ${clip(why) as string}`);
  }
}

type Call = Readonly<Record<string, unknown>>;

function cmdGet(s: Session, io: Io, call: Call): number {
  const page = s.corpus.need(call['id'] as string);
  const meta = s.corpus.meta(page.slug);
  const blocks = s.blocks(page);
  const only = (call['block'] as string | undefined)?.split(',') ?? null;
  const missing = (only ?? []).filter((b) => !Object.hasOwn(blocks, b));
  if (missing.length > 0) {
    io.err(`no block ${missing.map((b) => `"${b}"`).join(', ')} on ${page.slug}. has: ${Object.keys(blocks).join(', ')}`);
    return 1;
  }
  const picked = only === null ? blocks : Object.fromEntries(only.map((b) => [b, blocks[b] as string]));
  const doc = s.doc(page.slug);
  const items = {
    ...('wild' in picked ? { wild: wildItems(doc) } : {}),
    ...('production' in picked ? { production: productionItems(doc) } : {}),
    ...('explain' in picked ? { explain: explainItems(doc) } : {}),
    ...('examples' in picked ? { examples: examplesItems(doc) } : {}),
    ...('usecases' in picked ? { usecases: usecasesItems(doc) } : {}),
  };
  if (s.args.flag('json')) {
    const route = `/${page.path}`;
    io.out(
      json({
        id: page.slug,
        name: meta.title,
        kind: page.kind,
        band: page.band,
        group: page.group,
        essence: meta.essence,
        path: page.path,
        source: page.source,
        area: meta.area,
        status: meta.status,
        owner: meta.owner,
        tags: meta.tags,
        aliases: meta.aliases,
        solves: meta.solves,
        favourite: meta.favourite,
        route,
        markdown: route.replace(/\.html$/, '.md'),
        blocks: picked,
        ...(Object.keys(items).length > 0 ? { items } : {}),
        relations: s.relations(page.slug),
        themes: s.corpus.themesOf(page.slug),
      }),
    );
    return 0;
  }
  const head = { id: page.slug, name: meta.title, kind: page.kind, band: page.band, group: page.group, essence: meta.essence, path: page.path, source: page.source };
  io.out(pageText({ ...head, blocks: picked }, only === null));
  return 0;
}

function cmdRelated(s: Session, io: Io, call: Call): number {
  const page = s.corpus.need(call['id'] as string);
  const rels = s.relations(page.slug);
  if (s.args.flag('json')) {
    io.out(json(rels));
    return 0;
  }
  io.out(`# ${s.corpus.meta(page.slug).title} — ${rels.length} relations\n`);
  printRelations(io, rels);
  const themes = s.corpus.themesOf(page.slug);
  if (themes.length > 0) {
    io.out('\nIn themes:');
    for (const t of themes) io.out(`  ${t.id} — ${t.role}`);
  }
  return 0;
}

function storeOf(s: Session): string | null {
  const store = s.args.opt('store') ?? s.env['ATLAS_RAG_STORE'];
  return store === undefined || store === '' ? null : store;
}

function laneLine(r: Ranked): string {
  if (r.lane === 'keyword') return `lane: keyword — fallback: ${r.fallback}`;
  const state = r.store.fresh ? 'fresh' : `stale ${String(r.store.staleDocs)}`;
  return `lane: hybrid — store ${r.store.path} (${r.store.embedder}), ${state}; ${r.settings}`;
}

interface Found {
  readonly n: CatalogNode;
  readonly why: string | null;
  readonly doc: HitDoc | null;
  readonly passage: string | null;
}

const foundByKeyword = (x: Pick<Scored, 'n' | 'why'>): Found => ({ n: x.n, why: x.why, doc: null, passage: null });

async function rankHybrid(s: Session, io: Io, q: string, limit: number): Promise<{ r: Ranked; pages: readonly Found[] }> {
  let lane = s.lane;
  if (lane === null) {
    const { HybridLane } = await import('../rag/lane.js');
    const store = storeOf(s);
    const embed = s.args.opt('embed') ?? s.env['ATLAS_RAG_EMBED'];
    const env = { ...s.env, ATLAS_RAG_STORE: store ?? '', ...(embed === undefined ? {} : { ATLAS_RAG_EMBED: embed }) };
    lane = new HybridLane(s.corpus.root, env, (line) => io.err(`kb.mjs: ${line}`));
  }
  const r = await lane.rank(q, s, limit, s.caller?.signal);
  const pages: readonly Found[] =
    r.lane === 'hybrid'
      ? r.pages.map((p) => ({ n: p.node, why: p.why, doc: p.doc, passage: p.passage }))
      : (await s.search(q.toLowerCase(), s.candidates(), limit)).map(foundByKeyword);
  return { r, pages };
}

async function cmdFind(s: Session, io: Io, call: Call): Promise<number> {
  const raw = (call['q'] as string | undefined) ?? '';
  const q = raw.toLowerCase();
  if (q === '') {
    listing(io, s, s.candidates());
    return 0;
  }
  const limit = (call['limit'] as number | undefined) ?? FIND_LIMIT;
  const lane = (call['lane'] as Lane | undefined) ?? (storeOf(s) === null ? 'keyword' : 'hybrid');
  const fields = (call['fields'] as readonly string[] | undefined) ?? [];
  const { r, pages } =
    lane === 'hybrid'
      ? await rankHybrid(s, io, raw, limit)
      : { r: null, pages: (await s.search(q, s.candidates(), limit)).map(foundByKeyword) };
  if (s.args.flag('json')) {
    const envelope: FindEnvelope = {
      lane: r?.lane ?? 'keyword',
      store: r?.store ?? null,
      fallback: r?.fallback ?? null,
      settings: r?.settings ?? null,
      hits: pages.map((p) => hitOf(p.n, p.why, p.doc, p.passage, fields)),
    };
    io.out(json(envelope));
    return 0;
  }
  if (pages.length === 0) io.out(`no match for "${q}"`);
  else {
    printMatches(io, pages);
    io.out(`\n${String(pages.length)} match(es). Next: kb.mjs get <id> [--block usage]`);
  }
  if (r !== null) io.out(laneLine(r));
  return 0;
}

async function cmdBrief(s: Session, io: Io, call: Call): Promise<number> {
  const q = (call['q'] as string).toLowerCase();
  const limit = (call['limit'] as number | undefined) ?? BRIEF_MATCHES;
  const scored = await s.search(q, s.candidates(), limit);
  if (scored.length === 0 && !s.args.flag('json')) {
    io.out(`no match for "${q}"`);
    return 0;
  }
  let themeId = s.args.opt('theme');
  if (themeId !== null && s.corpus.page(themeId)?.kind !== 'theme') {
    io.err(`not a theme id: ${themeId}`);
    return 1;
  }
  if (themeId === null) {
    themeId = scored.find((x) => x.n.kind === 'theme')?.n.id ?? null;
    if (themeId === null) {
      const counts = new Map<string, number>();
      for (const { n } of scored) for (const t of s.corpus.themesOf(n.id)) counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
      themeId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    }
  }
  const decide = themeId === null ? null : (s.blocks(s.corpus.need(themeId))['decide'] ?? null);
  const related: Record<string, Relation[]> = {};
  for (const { n } of scored.slice(0, 3)) if (n.kind !== 'theme') related[n.id] = s.relations(n.id);

  if (s.args.flag('json')) {
    io.out(json({ query: q, matches: scored.map((x) => ({ ...x.n, why: x.why })), theme: themeId === null ? null : { id: themeId, decide }, related }));
    return 0;
  }
  io.out(`# brief: ${q}\n\n## matches\n`);
  printMatches(io, scored);
  if (themeId !== null) {
    io.out(`\n## theme: ${themeId} — decide\n`);
    io.out(decide ?? '(no decide block on this theme)');
  }
  for (const [id, rels] of Object.entries(related)) {
    io.out(`\n## related: ${id}\n`);
    printRelations(io, rels);
  }
  io.out('\nNext: kb.mjs get <id> --block usage|tradeoffs');
  return 0;
}

function listing(io: Io, s: Session, rows: readonly CatalogNode[]): void {
  if (s.args.flag('json')) {
    io.out(json(rows));
    return;
  }
  for (const n of rows) io.out(`${n.id.padEnd(28)} ${n.essence}`);
  io.out(`\n${rows.length} entries.`);
}

function cmdLs(s: Session, io: Io): number {
  listing(io, s, s.candidates());
  return 0;
}

async function cmdDoc(s: Session, io: Io, call: Call): Promise<number> {
  const id = call['doc'] as string;
  const { docOf } = await import('../rag/docs.js');
  const d = docOf(s.corpus, id);
  io.out(s.args.flag('json') ? json({ path: d.path, frontmatter: d.meta, body: d.body }) : d.text);
  return 0;
}

function pageOfFile(s: Session, file: string): Page {
  const abs = path.resolve(file);
  const rel = path.relative(s.corpus.root, abs).split(path.sep).join('/');
  if (!fs.existsSync(abs)) throw new KbError(`no such file: ${file}`);
  if (!rel.startsWith('docs/')) throw new KbError(`not under docs/: ${file}`);
  const page = s.corpus.pages.find((p) => p.source === rel);
  if (page !== undefined) return page;
  const other = s.corpus.otherRows.find((r) => r.source === rel);
  if (other !== undefined) throw new KbError(`${rel}: the structure file lists it in area "${other.area}", which holds no knowledge-base kind — kb.mjs reads the seven kinds only`);
  throw new KbError(`${rel}: no row in docs/data/site-structure.json lists this page`);
}

function cmdValidate(s: Session, io: Io): number {
  const file = s.args.opt('file');
  const id = s.args.positional[1];
  const targets = file !== null ? [pageOfFile(s, file)] : id !== undefined ? [s.corpus.need(id)] : [...s.corpus.pages];
  const findings = validateFindings(s.corpus, targets, (p) => s.doc(p.slug));
  const problems = findings.map(findingText);
  if (s.args.flag('json')) io.out(json({ pages: targets.length, problems, findings }));
  else if (problems.length > 0) {
    io.err(`${problems.length} problem(s) across ${targets.length} page(s):`);
    for (const p of problems) io.err(`  ${p}`);
  } else io.out(`OK — ${targets.length} page(s) structurally valid.`);
  return problems.length > 0 ? 1 : 0;
}

function cmdBacklinks(s: Session, io: Io): number {
  const page = s.corpus.need(s.args.positional[1]);
  const inbound: { from: string; type: string; verb: string; label: string; note: string }[] = [];
  const mentionedBy: string[] = [];
  for (const other of s.corpus.listing) {
    if (other.slug === page.slug) continue;
    for (const r of s.relations(other.slug)) if (r.to === page.slug) inbound.push({ from: other.slug, type: r.type, verb: r.verb, label: r.label, note: r.note });
    if (s.mentions(other).includes(page.slug)) mentionedBy.push(other.slug);
  }
  const out = { id: page.slug, inbound, mentionedBy, mentions: s.mentions(page) };
  if (s.args.flag('json')) {
    io.out(json(out));
    return 0;
  }
  io.out(`# ${s.corpus.meta(page.slug).title} — ${inbound.length} inbound relation(s)\n`);
  for (const r of inbound) io.out(`  ${r.from}  [${r.verb}]${r.note === '' ? '' : ` — ${r.note}`}`);
  if (mentionedBy.length > 0) io.out(`\nMentioned in prose by: ${mentionedBy.join(', ')}`);
  if (out.mentions.length > 0) io.out(`Mentions in its own prose: ${out.mentions.join(', ')}`);
  return 0;
}

function cmdRefs(s: Session, io: Io): number {
  const file = s.args.opt('file');
  const page = file !== null ? pageOfFile(s, file) : s.corpus.need(s.args.positional[1]);
  const doc = s.doc(page.slug);
  const relations = s.relations(page.slug).map((r) => ({ rel: r.type, verb: r.verb, to: r.to }));
  const members = s.corpus.membersOf(page.slug).map((m) => ({ to: m.id, role: m.role }));
  const fluency = fluencyOf(s, page);
  const uniq = (urls: readonly string[]): string[] => {
    const out: string[] = [];
    for (const u of urls) {
      const t = s.corpus.linkTarget(page.source, u)?.slug;
      if (t !== undefined && t !== page.slug && !out.includes(t)) out.push(t);
    }
    return out;
  };
  const prose = uniq(proseLinks(doc));
  const clicks = uniq(clickTargets(doc));
  const typed = new Set([...relations.map((r) => r.to), ...members.map((m) => m.to), ...fluency]);
  const untyped = [...new Set([...prose, ...clicks])].filter((t) => !typed.has(t));
  if (s.args.flag('json')) {
    io.out(json({ id: page.slug, path: page.path, source: page.source, relations, members, fluency, proseLinks: prose, clicks, untyped }));
    return 0;
  }
  io.out(`# ${s.corpus.meta(page.slug).title}  [${page.slug}]\n`);
  const byVerb = new Map<string, string[]>();
  for (const r of relations) byVerb.set(r.verb, [...(byVerb.get(r.verb) ?? []), r.to]);
  io.out(`relations (${relations.length})`);
  for (const [verb, list] of byVerb) io.out(`  ${verb}: ${list.join(', ')}`);
  if (members.length > 0) io.out(`\ntheme members (${members.length})\n  ${members.map((m) => `${m.to}${m.role === '' ? '' : ` [${m.role}]`}`).join(', ')}`);
  if (fluency.length > 0) io.out(`\nfluency tie-ins (${fluency.length})\n  ${fluency.join(', ')}`);
  const section = (label: string, list: readonly string[]): void => io.out(`\n${label} (${list.length})${list.length > 0 ? `\n  ${list.join(', ')}` : ''}`);
  section('prose links', prose);
  section('mermaid clicks', clicks);
  section('untyped — linked in prose, no typed relation', untyped);
  return 0;
}

function fluencyOf(s: Session, page: Page): string[] {
  const touring = s.corpus.paths.profiles.filter((p) => p.stages.includes(page.route)).map((p) => p.id);
  const named = Object.keys(s.corpus.paths.notes[page.route] ?? {}).filter((t) => touring.includes(t));
  return [...named, ...touring.filter((t) => !named.includes(t))];
}

const document = (value: unknown): string => serialize(value).slice(0, -1);

function cmdRecord(s: Session, io: Io, call: Call): number {
  const id = s.args.positional[1];
  const only = (call['block'] as string | undefined) ?? null;
  if (s.args.flag('all')) {
    if (id !== undefined || only !== null) throw new KbUsageError(`--all takes no id and no --block. usage: ${usageLine('record')}`);
    const lines = s.corpus.listing.map((p) => JSON.stringify(recordOf(s.corpus, p.slug)));
    for (const line of lines) io.out(line);
    return 0;
  }
  io.out(document(recordOf(s.corpus, call['id'] as string, only === null ? {} : { blocks: only.split(',') })));
  return 0;
}

function cmdGraph(s: Session, io: Io): number {
  io.out(document(graphOf(s.corpus)));
  return 0;
}

function cmdSpec(s: Session, io: Io): number {
  io.out(s.args.flag('json') ? json({ operations: publishedOps() }) : specText());
  return 0;
}

function cmdResolve(s: Session, io: Io): number {
  const refs = s.args.positional.slice(1);
  if (refs.length === 0) throw new KbUsageError(`usage: ${usageLine('resolve')}`);
  const results = resolveRefs(s.corpus, refs);
  if (s.args.flag('json')) io.out(document(results));
  else for (const r of results) io.out(resolveLine(r));
  return results.every((r) => r.status === 'ok') ? 0 : 1;
}

async function cmdReindex(s: Session, io: Io, call: Call): Promise<number> {
  return reindexInto(s, io, storeOf(s), s.args.opt('embed'), (call['ids'] as readonly string[] | undefined) ?? [], call['dry'] === true);
}

async function reindexInto(s: Session, io: Io, store: string | null, embed: string | null, ids: readonly string[], dry: boolean): Promise<number> {
  const { answerLine, reindex } = await import('../rag/reindex.js');
  const answer = await reindex({
    root: s.corpus.root,
    store,
    embed: embed ?? s.env['ATLAS_RAG_EMBED'] ?? null,
    env: s.env,
    ids,
    dry,
    log: (line) => io.err(`kb.mjs: ${line}`),
    signal: s.caller?.signal,
    onProgress: s.caller?.progress,
  });
  io.out(s.args.flag('json') ? json(answer) : answerLine(answer, dry));
  return 0;
}

function writtenIds(cmd: string, positional: readonly string[]): string[] {
  const at = cmd === 'link' ? [1, 3] : cmd === 'unlink' ? [1, 2] : [1];
  return [...new Set(at.map((i) => positional[i]).filter((id): id is string => id !== undefined))];
}

async function writeThenReindex(s: Session, io: Io, cmd: string, writer: (s: Session, io: Io, opts: { today: string }) => number, day: string): Promise<number> {
  const reindexing = s.args.flag('reindex');
  const store = s.env['ATLAS_RAG_STORE'] ?? '';
  if (reindexing && store === '') throw new KbUsageError('--reindex needs a vector store: set ATLAS_RAG_STORE, as in sqlite:tmp/rag.sqlite');
  const code = writer(s, io, { today: day });
  if (code !== 0 || !reindexing) return code;
  try {
    return await reindexInto(s, io, store, null, writtenIds(cmd, s.args.positional), false);
  } catch (e) {
    if (!(e instanceof KbError)) throw e;
    throw new KbError(`the write landed, and the reindex was refused: ${e.message}`);
  }
}

interface Reader {
  readonly run: (s: Session, io: Io, call: Call) => number | Promise<number>;
  readonly own?: (a: Args) => readonly string[];
}

const FILTERS = ['kind', 'band', 'tag'] as const;

const READ: Readonly<Record<OpName | SupersetName, Reader>> = {
  find: { run: cmdFind, own: (a) => (a.positional.slice(1).join(' ') === '' && FILTERS.some((f) => a.opt(f) !== null) ? ['q'] : []) },
  brief: { run: cmdBrief },
  get: { run: cmdGet },
  record: { run: cmdRecord, own: (a) => (a.flag('all') ? ['id'] : []) },
  related: { run: cmdRelated },
  resolve: { run: cmdResolve, own: () => ['cite'] },
  doc: { run: cmdDoc },
  ls: { run: cmdLs },
  reindex: { run: cmdReindex },
  backlinks: { run: cmdBacklinks },
  refs: { run: cmdRefs },
  validate: { run: cmdValidate },
  graph: { run: cmdGraph },
  spec: { run: cmdSpec },
};

function coerced(arg: OpArg, raw: string): unknown {
  if (arg.type === 'integer' && /^-?\d+$/.test(raw)) return Number(raw);
  if (arg.type === 'array') return raw.split(',').map((v) => v.trim()).filter((v) => v !== '');
  return raw;
}

function checkedCall(op: Op, a: Args, own: readonly string[]): Call {
  const call: Record<string, unknown> = {};
  const words = a.positional.slice(1);
  for (const [key, arg] of Object.entries(op.args)) {
    if (key === 'json' || arg.servers === true || own.includes(key)) continue;
    if (key === op.positional?.arg) {
      if (words.length > 0) call[key] = arg.type === 'array' ? words : words.join(' ');
    } else if (arg.type === 'boolean') {
      if (a.flag(key)) call[key] = true;
    } else {
      const aliases = op.cli.flags.filter((f) => f.alias === key).map((f) => flagName(f.flag));
      const raw = [key, ...aliases].map((k) => a.opt(k)).find((v) => v !== null);
      if (raw !== undefined) call[key] = coerced(arg, raw as string);
    }
  }
  const why = argProblem({ args: op.args, required: op.required.filter((k) => !own.includes(k)) }, call);
  if (why !== null) throw new KbUsageError(why);
  return call;
}

export interface RunOptions {
  readonly today?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly lane?: HybridLane;
  readonly caller?: Caller;
}

function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

async function dispatch(argv: readonly string[], io: Io, root: string | Corpus, opts: RunOptions): Promise<number> {
  const first = parseArgs(argv);
  if (first.flag('level')) throw new KbUsageError('--level is gone: reading levels were retired, a page reads at one depth');
  const cmd = first.positional[0];
  if (cmd === undefined) {
    io.out(usageText(USAGE_HEADER));
    return 0;
  }
  const retired = own(RETIRED, cmd);
  if (retired !== undefined) throw new KbUsageError(retired);
  const reader = own(READ, cmd);
  const writer = own(WRITE, cmd);
  if (reader === undefined && writer === undefined) {
    throw new KbUsageError(`unknown command: ${cmd}. The commands are ${CLI_COMMANDS.map((c) => c.name).join(', ')}; kb.mjs with no command prints the usage`);
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    io.out(helpText(cmd));
    return 0;
  }
  const args = parseArgs(argv, flagsOf(cmd));
  const op = opOf(cmd);
  const call = op === undefined ? {} : checkedCall(op, args, (reader as Reader).own?.(args) ?? []);
  const session = new Session(typeof root === 'string' ? new Corpus(root) : root, args, opts.env, opts.lane ?? null, opts.caller ?? null);
  if (writer !== undefined) return writeThenReindex(session, io, cmd, writer, opts.today ?? today());
  const code = await (reader as Reader).run(session, io, call);
  session.corpus.saveDerived();
  return code;
}

export async function run(argv: readonly string[], io: Io, root: string | Corpus, opts: RunOptions = {}): Promise<number> {
  try {
    return await dispatch(argv, io, root, opts);
  } catch (e) {
    if (!(e instanceof KbError)) throw e;
    io.err(e.message);
    return e instanceof KbUsageError ? 2 : 1;
  }
}

export function quietOnClose(stream: NodeJS.WritableStream): void {
  stream.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE') throw e;
  });
}

export function main(moduleUrl: string, argv: readonly string[] = process.argv): void {
  const entry = argv[1];
  if (entry === undefined || pathToFileURL(path.resolve(entry)).href !== moduleUrl) return;
  quietOnClose(process.stdout);
  const io: Io = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) };
  run(argv.slice(2), io, rootFrom(process.env), { env: process.env }).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`kb.mjs: ${String(err)}\n`);
      process.exitCode = 2;
    },
  );
}

main(import.meta.url);
