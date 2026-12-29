import { CONTRACTS, SCHEMA_BASES, schemaUrl } from '../contract/contract.js';
import type { AreaRef } from '../lib/kb-place.js';
import { anchorsOf, buildBody, flatten, RecordError, type Block, type Body, type BodyNode, type Inline, type LinkRef } from '../lib/kb-record.js';
import { inverseOf, labelOf, relationGroups, type RelationRecord, type Verbs } from '../lib/render-relations.js';
import { loadCards } from '../lib/site-prerequisites.js';

import { KbError, KbUsageError, type Corpus, type Page } from './corpus.js';
import { mdPlain } from './page.js';

export interface EdgeRef {
  readonly a: string;
  readonly verb: string;
  readonly b: string;
}

export interface Maps {
  readonly id: string;
  readonly label: string;
}

export interface Relation {
  readonly type: string;
  readonly verb: string;
  readonly to: string;
  readonly label: string;
  readonly note: string;
}

export interface RelationRow {
  readonly verb: string;
  readonly label: string;
  readonly inverse: string;
  readonly to: string;
  readonly title: string;
  readonly kind: string;
  readonly route: string;
  readonly note: Inline;
  readonly group: string;
  readonly maps: Maps | null;
  readonly edge: EdgeRef;
}

export interface Stop {
  readonly id: string;
  readonly title: string;
  readonly route: string;
  readonly role: Inline;
}

export interface Prerequisites {
  readonly requires: readonly string[];
  readonly related: readonly string[];
}

export interface SourceRef {
  readonly path: string;
  readonly sha256: string;
}

export interface PageRecord {
  readonly $schema: string;
  readonly contract: string;
  readonly scope: readonly string[] | null;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly area: string;
  readonly areaChain: readonly AreaRef[];
  readonly status: string;
  readonly owner: string;
  readonly tags: readonly string[];
  readonly aliases: readonly string[];
  readonly solves: readonly string[];
  readonly favourite: boolean;
  readonly route: string;
  readonly markdown: string;
  readonly source: SourceRef;
  readonly intro: readonly BodyNode[];
  readonly blocks: readonly Block[];
  readonly relations: readonly RelationRow[];
  readonly themes: readonly Stop[];
  readonly tour: readonly Stop[];
  readonly prerequisites: Prerequisites;
  readonly links: readonly LinkRef[];
  readonly mentions: readonly string[];
  readonly anchors: Readonly<Record<string, string>>;
}

export interface RecordOptions {
  readonly blocks?: readonly string[];
}

const noteOf = (md: string): Inline => ({ text: mdPlain(md), md });

const siblingOf = (route: string, ext: string): string => route.replace(/\.html$/, ext);

function bodyOf(corpus: Corpus, page: Page): Body {
  return corpus.cached(`record-body:${page.slug}`, () => {
    const doc = corpus.doc(page.slug);
    try {
      return buildBody(doc.tree, doc.source, { linkTarget: (href) => corpus.linkTarget(page.source, href)?.slug ?? null });
    } catch (e) {
      if (e instanceof RecordError) throw new KbError(`${page.slug}: ${e.message}`);
      throw e;
    }
  });
}

interface Part {
  readonly scope: readonly string[] | null;
  readonly intro: readonly BodyNode[];
  readonly blocks: readonly Block[];
  readonly links: readonly LinkRef[];
  readonly anchors: Readonly<Record<string, string>>;
}

function partOf(corpus: Corpus, page: Page, names: readonly string[] | undefined): Part {
  const body = bodyOf(corpus, page);
  if (names === undefined) return { scope: null, intro: body.intro, blocks: body.blocks, links: body.links, anchors: body.anchors };
  const has = body.blocks.map((b) => b.name);
  const unknown = names.find((n) => !has.includes(n));
  if (unknown !== undefined) throw new KbError(`no block "${unknown}" on ${page.slug}. has: ${has.join(', ')}`);
  const kept = body.blocks.filter((b) => names.includes(b.name));
  return {
    scope: kept.map((b) => b.name),
    intro: [],
    blocks: kept,
    links: body.links.filter((l) => l.block !== null && names.includes(l.block)),
    anchors: anchorsOf({ intro: [], blocks: kept }),
  };
}

const mapsOf = (id: string | undefined, label: string | undefined): Maps | null => (id === undefined ? null : { id, label: label ?? '' });

function rowOf(corpus: Corpus, r: RelationRecord, end: 'a' | 'b'): RelationRow {
  const { verbs } = corpus.model;
  const own = end === 'a';
  const verb = own ? r.verb : inverseOf(r.verb, verbs);
  const to = own ? r.b : r.a;
  const note = own ? r.note_a : r.note_b;
  const target = corpus.page(to);
  if (target === undefined) throw new KbError(`${own ? r.a : r.b}: the relation ${r.a} ${r.verb} ${r.b} names "${to}", which is no page`);
  const label = labelOf({ verb, to, note }, verbs);
  return {
    verb,
    label,
    inverse: own ? inverseOf(r.verb, verbs) : r.verb,
    to,
    title: corpus.meta(to).title,
    kind: target.kind,
    route: target.route,
    note: noteOf(note),
    group: (own ? r.group_a : r.group_b) ?? label,
    maps: own ? mapsOf(r.maps_a, r.maps_label_a) : mapsOf(r.maps_b, r.maps_label_b),
    edge: { a: r.a, verb: r.verb, b: r.b },
  };
}

function relationRows(corpus: Corpus, slug: string): RelationRow[] {
  const { verbs, relOrder } = corpus.model;
  const file = corpus.relations;
  const order = relationGroups(slug, file, verbs, relOrder).map((g) => g.label);
  const rows: RelationRow[] = [];
  for (const r of file.relations) {
    if (r.a === slug) rows.push(rowOf(corpus, r, 'a'));
    if (r.b === slug) rows.push(rowOf(corpus, r, 'b'));
  }
  return order.flatMap((label) => rows.filter((row) => row.group === label));
}

const stopOf = (corpus: Corpus, page: Page, role: string): Stop => ({ id: page.slug, title: corpus.meta(page.slug).title, route: page.route, role: noteOf(role) });

function stopsOf(corpus: Corpus, theme: string): Stop[] {
  return corpus.membersOf(theme).flatMap((m) => {
    const page = corpus.page(m.id);
    return page === undefined ? [] : [stopOf(corpus, page, m.role)];
  });
}

export function recordOf(corpus: Corpus, id: string, opts: RecordOptions = {}): PageRecord {
  const page = corpus.need(id);
  const meta = corpus.meta(page.slug);
  const part = partOf(corpus, page, opts.blocks);
  const card = loadCards(corpus.root).get(page.route);
  return {
    $schema: schemaUrl(SCHEMA_BASES.record),
    contract: CONTRACTS.record,
    scope: part.scope,
    id: page.slug,
    title: meta.title,
    description: meta.essence,
    kind: page.kind,
    band: page.band,
    group: page.group,
    area: page.area,
    areaChain: page.areaChain,
    status: meta.status,
    owner: meta.owner,
    tags: meta.tags,
    aliases: meta.aliases,
    solves: meta.solves,
    favourite: meta.favourite,
    route: page.route,
    markdown: siblingOf(page.route, '.md'),
    source: { path: page.source, sha256: corpus.digest(page.slug) },
    intro: part.intro,
    blocks: part.blocks,
    relations: relationRows(corpus, page.slug),
    themes: corpus.themesOf(page.slug).map((t) => stopOf(corpus, corpus.need(t.id), t.role)),
    tour: stopsOf(corpus, page.slug),
    prerequisites: { requires: card?.requires.map((l) => l.id) ?? [], related: card?.related.map((l) => l.id) ?? [] },
    links: part.links,
    mentions: corpus.mentions(page.slug),
    anchors: part.anchors,
  };
}

export interface GraphVerb {
  readonly id: string;
  readonly label: string;
  readonly inverse: string;
  readonly symmetric: boolean;
}

export interface GraphNode {
  readonly id: string;
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly title: string;
  readonly route: string;
  readonly record: string;
}

export interface GraphEdge {
  readonly a: string;
  readonly verb: string;
  readonly b: string;
  readonly inverse: string;
  readonly noteA: Inline;
  readonly noteB: Inline;
  readonly groupA: string;
  readonly groupB: string;
  readonly mapsA: Maps | null;
  readonly mapsB: Maps | null;
}

export interface GraphTour {
  readonly theme: string;
  readonly stages: readonly { readonly id: string; readonly role: Inline }[];
}

export interface GraphMention {
  readonly from: string;
  readonly to: string;
}

export interface PageGraph {
  readonly $schema: string;
  readonly contract: string;
  readonly verbs: readonly GraphVerb[];
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly tours: readonly GraphTour[];
  readonly mentions: readonly GraphMention[];
}

function edgeOf(verbs: Verbs, r: RelationRecord): GraphEdge {
  const inverse = inverseOf(r.verb, verbs);
  return {
    a: r.a,
    verb: r.verb,
    b: r.b,
    inverse,
    noteA: noteOf(r.note_a),
    noteB: noteOf(r.note_b),
    groupA: r.group_a ?? labelOf({ verb: r.verb, to: r.b, note: r.note_a }, verbs),
    groupB: r.group_b ?? labelOf({ verb: inverse, to: r.a, note: r.note_b }, verbs),
    mapsA: mapsOf(r.maps_a, r.maps_label_a),
    mapsB: mapsOf(r.maps_b, r.maps_label_b),
  };
}

export function graphOf(corpus: Corpus): PageGraph {
  const { verbs } = corpus.model;
  return {
    $schema: schemaUrl(SCHEMA_BASES.graph),
    contract: CONTRACTS.graph,
    verbs: Object.entries(verbs).map(([id, v]) => ({ id, label: v.label, inverse: inverseOf(id, verbs), symmetric: v.symmetric === true })),
    nodes: corpus.listing.map((p) => ({
      id: p.slug,
      kind: p.kind,
      band: p.band,
      group: p.group,
      title: corpus.meta(p.slug).title,
      route: p.route,
      record: siblingOf(p.route, '.json'),
    })),
    edges: corpus.relations.relations.map((r) => edgeOf(verbs, r)),
    tours: corpus.paths.profiles.flatMap((prof) =>
      corpus.page(prof.id) === undefined ? [] : [{ theme: prof.id, stages: stopsOf(corpus, prof.id).map((s) => ({ id: s.id, role: s.role })) }],
    ),
    mentions: corpus.listing.flatMap((p) => corpus.mentions(p.slug).map((to) => ({ from: p.slug, to }))),
  };
}

export type RefStatus = 'ok' | 'moved' | 'ambiguous' | 'changed' | 'gone';

export interface Pin {
  readonly id: string;
  readonly fp: string | null;
}

export interface Resolved {
  readonly ref: string;
  readonly page: string;
  readonly id: string;
  readonly fp: string | null;
  readonly status: RefStatus;
  readonly now: Pin | null;
  readonly pointer: string | null;
  readonly block: string | null;
  readonly group: string | null;
  readonly text: string | null;
}

interface Element {
  readonly id: string;
  readonly fp: string | null;
  readonly pointer: string;
  readonly text: string;
  readonly block: string | null;
  readonly group: string | null;
}

function elementsOf(corpus: Corpus, page: Page): readonly Element[] {
  return corpus.cached(`record-elements:${page.slug}`, () => {
    const body = bodyOf(corpus, page);
    const texts = new Map(flatten(body).map((e) => [e.id, e.text]));
    return Object.entries(body.anchors).map(([id, pointer]): Element => {
      let at: unknown = { intro: body.intro, blocks: body.blocks };
      let group: string | null = null;
      for (const step of pointer.split('/').slice(1)) {
        at = (at as Record<string, unknown>)[step];
        const node = at as { type?: unknown; value?: unknown };
        if (node.type === 'group') group = node.value as string;
      }
      const inBlock = /^\/blocks\/(\d+)/.exec(pointer);
      return {
        id,
        fp: (at as { fp?: string | null }).fp ?? null,
        pointer,
        text: texts.get(id) as string,
        block: inBlock === null ? null : (body.blocks[Number(inBlock[1])] as Block).name,
        group,
      };
    });
  });
}

const FINGERPRINT = /^[0-9a-f]{8}$/;

interface Citation {
  readonly ref: string;
  readonly page: string;
  readonly id: string;
  readonly fp: string | null;
}

function parseRef(ref: string): Citation {
  const hash = ref.indexOf('#');
  if (hash < 0) throw new KbUsageError(`${ref}: not a citation — write <id>#<element>, and @<fp> after it to pin its words`);
  const segments = (ref.slice(0, hash).split('?')[0] as string).split('/');
  const page = (segments.at(-1) as string).replace(/\.(?:md|html)$/, '');
  const tail = ref.slice(hash + 1);
  const at = tail.indexOf('@');
  const id = at < 0 ? tail : tail.slice(0, at);
  const fp = at < 0 ? null : tail.slice(at + 1);
  if (page === '') throw new KbUsageError(`${ref}: names no page before the #`);
  if (id === '') throw new KbUsageError(`${ref}: names no element after the #`);
  if (fp !== null && !FINGERPRINT.test(fp)) throw new KbUsageError(`${ref}: the fingerprint after @ is 8 lower-case hex digits`);
  return { ref, page, id, fp };
}

function resolveOne(corpus: Corpus, cited: Citation): Resolved {
  const page = corpus.page(cited.page);
  const elements = page === undefined ? [] : elementsOf(corpus, page);
  const same = elements.find((e) => e.id === cited.id);
  const fp = same?.fp === null ? null : cited.fp;
  const wording = fp === null ? [] : elements.filter((e) => e.fp === fp);
  let status: RefStatus;
  let now: Element | null;
  if (same !== undefined && (fp === null || same.fp === fp)) {
    status = 'ok';
    now = same;
  } else if (wording.length === 1) {
    status = 'moved';
    now = wording[0] as Element;
  } else if (wording.length > 1) {
    status = 'ambiguous';
    now = null;
  } else if (same !== undefined) {
    status = 'changed';
    now = same;
  } else {
    status = 'gone';
    now = null;
  }
  return {
    ref: cited.ref,
    page: cited.page,
    id: cited.id,
    fp,
    status,
    now: now === null ? null : { id: now.id, fp: now.fp },
    pointer: now === null ? null : now.pointer,
    block: now === null ? null : now.block,
    group: now === null ? null : now.group,
    text: now === null ? null : now.text,
  };
}

export function resolveRefs(corpus: Corpus, refs: readonly string[]): Resolved[] {
  return refs.map(parseRef).map((cited) => resolveOne(corpus, cited));
}

const STATUS_WIDTH = 10;

export function resolveLine(r: Resolved): string {
  const { now } = r;
  const tail = now === null ? '' : r.status === 'moved' ? ` → ${now.id}` : r.status === 'changed' ? ` → now @${now.fp as string}` : '';
  return `${r.status.padEnd(STATUS_WIDTH)}${r.ref}${tail}`;
}
