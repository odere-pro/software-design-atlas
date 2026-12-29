export interface PlaceArea {
  readonly id: string;
  readonly label?: string;
  readonly nestUnder?: string;
}

export interface PlaceStructure {
  readonly areas: readonly PlaceArea[];
}

export interface PlaceKind {
  readonly id: string;
  readonly folder: string;
}

export interface PlaceRow {
  readonly area: string;
  readonly source: string;
}

export interface AreaRef {
  readonly id: string;
  readonly label: string;
}

export interface Place {
  readonly kind: string;
  readonly band: string;
  readonly group: string;
  readonly area: string;
  readonly areaChain: readonly AreaRef[];
}

export function placeOf(structure: PlaceStructure, kinds: readonly PlaceKind[], row: PlaceRow): Place | null {
  const kind = kinds.find((k) => k.folder === row.source.split('/')[1])?.id;
  if (kind === undefined || !row.source.startsWith('docs/')) return null;
  const byId = new Map(structure.areas.map((a) => [a.id, a]));
  const chain: string[] = [];
  for (let cur: string | undefined = row.area; cur !== undefined && !chain.includes(cur); cur = byId.get(cur)?.nestUnder) chain.push(cur);
  return {
    kind,
    band: kind === 'pattern' ? (chain[chain.length - 2] ?? row.area) : kind,
    group: kind === 'pattern' ? row.area : kind,
    area: row.area,
    areaChain: [...chain].reverse().map((id) => ({ id, label: byId.get(id)?.label ?? id })),
  };
}
