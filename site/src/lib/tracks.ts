import { readTracks, type Tier } from '../../../tools/src/lib/tracks';
import { repoRoot } from './repo-root';
import { readTours, type Tour } from './tours';

export const TIER_LABEL: Readonly<Record<Tier, string>> = {
  intro: 'Intro',
  core: 'Core',
  advanced: 'Advanced',
};

export interface StartStep {
  id: string;
  label: string;
  route: string;
  tier?: Tier;
}

export interface StartTrack {
  id: string;
  label: string;
  blurb: string;
  steps: StartStep[];
  slugs: string[];
}

export function startTracks(
  root: string = repoRoot(),
  tours: readonly Tour[] = readTours(root),
): StartTrack[] {
  const file = readTracks(root);
  if (file === null) return [];
  const byId = new Map(tours.map((t) => [t.id, t]));
  const out: StartTrack[] = [];
  for (const t of file.tracks) {
    const steps: StartStep[] = [];
    const slugs = new Set<string>();
    for (const id of t.themes) {
      const tour = byId.get(id);
      if (tour === undefined) continue;
      const tier = file.tiers[id];
      steps.push({
        id,
        label: tour.label,
        route: tour.route,
        ...(tier === undefined ? {} : { tier }),
      });
      for (const s of tour.slugs) slugs.add(s);
    }
    if (steps.length > 0)
      out.push({ id: t.id, label: t.label, blurb: t.blurb, steps, slugs: [...slugs] });
  }
  return out;
}
