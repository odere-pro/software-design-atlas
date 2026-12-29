import { blockStamp } from './generated.js';
import { escapeMdText, guardTrailingBrace, relativeMd } from './md-text.js';

export const RELATIONS_SRC = 'docs/data/relations.json';
export const GENERATOR = 'gen-relations';
export const BLOCK = 'relationships';

export interface RelationRecord {
  readonly a: string;
  readonly verb: string;
  readonly b: string;
  readonly note_a: string;
  readonly note_b: string;
  readonly group_a?: string;
  readonly group_b?: string;
  readonly maps_a?: string;
  readonly maps_b?: string;
  readonly maps_label_a?: string;
  readonly maps_label_b?: string;
}

export interface RelationsFile {
  readonly version: number;
  readonly updated: string;
  readonly note: string;
  readonly relations: readonly RelationRecord[];
  readonly group_order?: Readonly<Record<string, readonly string[]>>;
}

export interface VerbInfo {
  readonly label: string;
  readonly inverse?: string;
  readonly symmetric?: boolean;
}
export type Verbs = Readonly<Record<string, VerbInfo>>;

export interface PageRef {
  readonly slug: string;
  readonly route: string;
  readonly source: string;
  readonly title: string;
}

export interface RelationSide {
  readonly verb: string;
  readonly to: string;
  readonly note: string;
  readonly group?: string;
  readonly maps?: string;
}

export function inverseOf(verb: string, verbs: Verbs): string {
  const v = verbs[verb];
  if (v === undefined) throw new Error(`relations: unknown verb "${verb}"`);
  return v.symmetric === true ? verb : (v.inverse ?? verb);
}

export function sidesOf(slug: string, file: RelationsFile, verbs: Verbs): RelationSide[] {
  const out: RelationSide[] = [];
  for (const r of file.relations) {
    if (r.a === slug) {
      out.push({
        verb: r.verb,
        to: r.b,
        note: r.note_a,
        ...(r.group_a === undefined ? {} : { group: r.group_a }),
        ...(r.maps_a === undefined ? {} : { maps: r.maps_a }),
      });
    }
    if (r.b === slug) {
      out.push({
        verb: inverseOf(r.verb, verbs),
        to: r.a,
        note: r.note_b,
        ...(r.group_b === undefined ? {} : { group: r.group_b }),
        ...(r.maps_b === undefined ? {} : { maps: r.maps_b }),
      });
    }
  }
  return out;
}

export function labelOf(side: RelationSide, verbs: Verbs): string {
  if (side.group !== undefined) return side.group;
  const v = verbs[side.verb];
  if (v === undefined) throw new Error(`relations: unknown verb "${side.verb}"`);
  return v.label;
}

export interface RelationGroup {
  readonly label: string;
  readonly sides: readonly RelationSide[];
}

function defaultOrder(labels: readonly string[], relOrder: readonly string[]): string[] {
  const rank = (l: string): number => {
    const i = relOrder.indexOf(l);
    return i === -1 ? relOrder.length : i;
  };
  return labels
    .map((l, i) => ({ l, i }))
    .sort((x, y) => rank(x.l) - rank(y.l) || x.i - y.i)
    .map((x) => x.l);
}

export function relationGroups(
  slug: string,
  file: RelationsFile,
  verbs: Verbs,
  relOrder: readonly string[],
): RelationGroup[] {
  const byLabel = new Map<string, RelationSide[]>();
  for (const side of sidesOf(slug, file, verbs)) {
    const label = labelOf(side, verbs);
    const list = byLabel.get(label) ?? [];
    list.push(side);
    byLabel.set(label, list);
  }
  const seen = [...byLabel.keys()];
  const fallback = defaultOrder(seen, relOrder);
  const pinned = file.group_order?.[slug];
  const order =
    pinned === undefined
      ? fallback
      : [...pinned.filter((l) => byLabel.has(l)), ...fallback.filter((l) => !pinned.includes(l))];
  return order.map((label) => ({ label, sides: byLabel.get(label) ?? [] }));
}

export function groupOrderToRecord(labels: readonly string[], relOrder: readonly string[]): string[] | null {
  const fallback = defaultOrder(labels, relOrder);
  const custom = labels.some((l) => !relOrder.includes(l));
  if (!custom && fallback.every((l, i) => l === labels[i])) return null;
  return [...labels];
}

export interface RenderContext {
  readonly verbs: Verbs;
  readonly relOrder: readonly string[];
  readonly pages: ReadonlyMap<string, PageRef>;
}

export function renderRelations(slug: string, file: RelationsFile, ctx: RenderContext): string[] {
  const self = ctx.pages.get(slug);
  if (self === undefined) throw new Error(`relations: no page "${slug}"`);
  const lines: string[] = [blockStamp(GENERATOR, RELATIONS_SRC, 'block')];
  for (const group of relationGroups(slug, file, ctx.verbs, ctx.relOrder)) {
    lines.push('', `**${escapeMdText(group.label)}**`, '');
    for (const side of group.sides) {
      const target = ctx.pages.get(side.to);
      if (target === undefined) throw new Error(`relations: ${slug} → ${side.to}: no such page`);
      const link = `[${escapeMdText(target.title)}](${relativeMd(self.source, target.source)})`;
      lines.push(guardTrailingBrace(`- ${link}${side.note === '' ? '' : ` — ${side.note}`}`));
    }
  }
  return lines;
}
