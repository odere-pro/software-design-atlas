import fs from 'node:fs';
import path from 'node:path';

export const TRACKS_FILE = 'docs/data/tracks.json';

export const TIERS = ['intro', 'core', 'advanced'] as const;
export type Tier = (typeof TIERS)[number];

export interface Track {
  readonly id: string;
  readonly label: string;
  readonly blurb: string;
  readonly themes: readonly string[];
}

export interface Tracks {
  readonly tracks: readonly Track[];
  readonly tiers: Readonly<Record<string, Tier>>;
}

export const FILE_KEYS = ['version', 'updated', 'note', 'tracks', 'tiers'] as const;
export const TRACK_KEYS = ['id', 'label', 'blurb', 'themes'] as const;

export const TRACK_COUNT = { min: 4, max: 6 } as const;
export const THEME_COUNT = { min: 3, max: 6 } as const;

export const isTier = (v: unknown): v is Tier => typeof v === 'string' && (TIERS as readonly string[]).includes(v);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function shapeTracks(value: unknown): Tracks | null {
  if (!isObj(value)) return null;
  const tracks: Track[] = [];
  for (const t of Array.isArray(value['tracks']) ? (value['tracks'] as unknown[]) : []) {
    if (!isObj(t)) continue;
    const { id, label, blurb, themes } = t;
    if (typeof id !== 'string' || typeof label !== 'string' || typeof blurb !== 'string' || !Array.isArray(themes)) continue;
    if (!themes.every((s) => typeof s === 'string')) continue;
    tracks.push({ id, label, blurb, themes: themes as string[] });
  }
  const tiers: Record<string, Tier> = {};
  const raw = value['tiers'];
  for (const [slug, tier] of Object.entries(isObj(raw) ? raw : {})) if (isTier(tier)) tiers[slug] = tier;
  return { tracks, tiers };
}

export function readTracks(root: string): Tracks | null {
  const file = path.join(root, TRACKS_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    return shapeTracks(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}
