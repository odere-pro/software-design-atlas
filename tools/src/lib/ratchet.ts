import { Allowlist, type AllowEntry } from './allowlist.js';

export const RATCHETS = ['explain', 'costs', 'description'] as const;
export type Ratchet = (typeof RATCHETS)[number];

export interface RatchetEntry extends AllowEntry {
  covers?: string;
  maxWords?: number;
}

export function ratchetProblem(entry: RatchetEntry): string | null {
  if (entry.covers !== undefined && !(RATCHETS as readonly string[]).includes(entry.covers)) {
    return `covers "${entry.covers}", which is none of ${RATCHETS.join(', ')}`;
  }
  if (entry.maxWords !== undefined && (!Number.isInteger(entry.maxWords) || entry.maxWords < 1)) return 'has a maxWords that is not a whole number above 0';
  return null;
}

export class Ratchets {
  private readonly lists: Record<Ratchet, Allowlist>;

  constructor(entries: readonly RatchetEntry[]) {
    const of = (r: Ratchet): RatchetEntry[] => entries.filter((e) => (e.covers ?? 'explain') === r);
    this.lists = { explain: new Allowlist(of('explain')), costs: new Allowlist(of('costs')), description: new Allowlist(of('description')) };
  }

  excuses(ratchet: Ratchet, page: string, words?: number): boolean {
    const entry = this.lists[ratchet].entryFor(page) as RatchetEntry | undefined;
    if (entry === undefined) return false;
    return words === undefined || entry.maxWords === undefined || words <= entry.maxWords;
  }

  unused(): RatchetEntry[] {
    return RATCHETS.flatMap((r) => this.lists[r].unused() as RatchetEntry[]);
  }
}
