export interface StructureHub {
  readonly description: string;
  readonly intro: string;
  readonly tags: readonly string[];
}

export interface StructurePage {
  readonly slug: string;
  readonly label: string;
  readonly source: string;
  readonly route?: string;
}

export type AreaNav = 'link' | 'none';

export interface StructureArea {
  readonly id: string;
  readonly label: string;
  readonly nav?: AreaNav;
  readonly nestUnder?: string;
  readonly generated?: string;
  readonly hub: StructureHub;
  readonly pages: readonly StructurePage[];
}

export interface Structure {
  readonly areas: readonly StructureArea[];
}

export interface PlacedPage {
  readonly area: string;
  readonly slug: string;
  readonly label: string;
  readonly source: string;
  readonly route: string;
  readonly rank: number;
}

export interface PlacedHub {
  readonly area: string;
  readonly route: string;
  readonly rank: number;
}

export function areaFolder(structure: Structure, id: string): string {
  const byId = new Map(structure.areas.map((a) => [a.id, a]));
  const seen = new Set<string>();
  const folderOf = (areaId: string): string => {
    const area = byId.get(areaId);
    if (area === undefined) throw new Error(`no area '${areaId}' in the structure file`);
    if (seen.has(areaId)) throw new Error(`area '${areaId}' nests under itself`);
    seen.add(areaId);
    const parent = area.nestUnder;
    if (parent === undefined) return area.id;
    const own = area.id.startsWith(`${parent}-`) ? area.id.slice(parent.length + 1) : area.id;
    return `${folderOf(parent)}/${own}`;
  };
  return folderOf(id);
}

export function areaChain(structure: Structure, id: string): StructureArea[] {
  const byId = new Map(structure.areas.map((a) => [a.id, a]));
  areaFolder(structure, id);
  const chain: StructureArea[] = [];
  for (let at: string | undefined = id; at !== undefined; at = byId.get(at)?.nestUnder) {
    chain.unshift(byId.get(at) as StructureArea);
  }
  return chain;
}

export function navOf(area: Pick<StructureArea, 'nav'>): AreaNav | 'default' {
  return area.nav ?? 'default';
}

export function linkPage(structure: Structure, areaId: string): PlacedPage | undefined {
  const area = structure.areas.find((a) => a.id === areaId);
  if (area === undefined || navOf(area) !== 'link') return undefined;
  return placedPages(structure).find((p) => p.area === areaId);
}

export function placedPages(structure: Structure): PlacedPage[] {
  const out: PlacedPage[] = [];
  for (const area of structure.areas) {
    if (navOf(area) === 'none') continue;
    const folder = areaFolder(structure, area.id);
    for (const page of area.pages) {
      const route = page.route ?? `/${folder}/${page.slug}.html`;
      out.push({
        area: area.id,
        slug: page.slug,
        label: page.label,
        source: page.source,
        route,
        rank: out.length,
      });
    }
  }
  return out;
}

export const NON_TREE_SOURCES: readonly string[] = ['generated'];

export function fromPageTree(page: Pick<PlacedPage, 'source'>): boolean {
  return !NON_TREE_SOURCES.includes(page.source);
}

export function placedHubs(structure: Structure): PlacedHub[] {
  const out: PlacedHub[] = [];
  structure.areas.forEach((area, rank) => {
    if (navOf(area) !== 'default') return;
    const route = `/${areaFolder(structure, area.id)}.html`;
    out.push({ area: area.id, route, rank });
  });
  return out;
}

export function isFolderStub(rel: string): boolean {
  return /[^/\\][/\\]index\.html$/.test(rel);
}

export function isHubRoute(structure: Structure, route: string): boolean {
  const bare = route.startsWith('/') ? route : `/${route}`;
  return placedHubs(structure).some((h) => h.route === bare);
}
