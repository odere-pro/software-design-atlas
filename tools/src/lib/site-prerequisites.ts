import fs from 'node:fs';
import path from 'node:path';

export const PREREQUISITES = 'docs/data/prerequisites.json';

export interface CardRecord {
  readonly id: string;
  readonly label: string;
  readonly definition: string;
  readonly route: string;
  readonly requires: readonly string[];
  readonly related: readonly string[];
}

export interface CardLink {
  readonly id: string;
  readonly label: string;
  readonly definition: string;
  readonly route: string;
}

export interface Card {
  readonly requires: readonly CardLink[];
  readonly related: readonly CardLink[];
}

export function cardsFrom(records: readonly CardRecord[]): Map<string, Card> {
  const byId = new Map(records.map((r) => [r.id, r]));
  const link = (from: CardRecord, id: string): CardLink => {
    const to = byId.get(id);
    if (to === undefined) {
      throw new Error(`${PREREQUISITES}: record '${from.id}' names '${id}', which no record declares — run: make gate G=check-prerequisites`);
    }
    return { id: to.id, label: to.label, definition: to.definition, route: to.route };
  };
  const cards = new Map<string, Card>();
  for (const r of records) {
    if (r.requires.length === 0 && r.related.length === 0) continue;
    cards.set(r.route, { requires: r.requires.map((id) => link(r, id)), related: r.related.map((id) => link(r, id)) });
  }
  return cards;
}

const cache = new Map<string, { stamp: number; cards: Map<string, Card> }>();

export function loadCards(root: string): Map<string, Card> {
  const file = path.join(root, PREREQUISITES);
  const stamp = fs.existsSync(file) ? fs.statSync(file).mtimeMs : -1;
  const hit = cache.get(root);
  if (hit !== undefined && hit.stamp === stamp) return hit.cards;
  const records = stamp === -1 ? [] : ((JSON.parse(fs.readFileSync(file, 'utf8')) as { records?: CardRecord[] }).records ?? []);
  const cards = cardsFrom(records);
  cache.set(root, { stamp, cards });
  return cards;
}
