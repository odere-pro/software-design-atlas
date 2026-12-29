import { blockStamp } from './generated.js';
import { printSuffix } from './kb-attrs.js';
import { escapeMdText, guardTrailingBrace, relativeMd } from './md-text.js';
import type { PageRef } from './render-relations.js';

export const LEARNING_PATHS_SRC = 'docs/data/learning-paths.json';
export const GENERATOR = 'gen-tours';
export const TOUR_BLOCK = 'tour';
export const FLUENCY_BLOCK = 'fluency';

export interface Profile {
  readonly id: string;
  readonly label: string;
  readonly stages: readonly string[];
}

export interface TourNote {
  readonly role: string;
  readonly tour: string;
  readonly fluency: string;
  readonly heading?: string;
}

export interface LearningPaths {
  readonly version: number;
  readonly updated: string;
  readonly note: string;
  readonly profiles: readonly Profile[];
  readonly notes: Readonly<Record<string, Readonly<Record<string, TourNote>>>>;
}

export interface RunsAs {
  readonly names: readonly string[];
}

export interface TourContext {
  readonly pages: ReadonlyMap<string, PageRef>;
  readonly runsAs?: ReadonlyMap<string, RunsAs>;
}

const EMPTY: TourNote = { role: '', tour: '', fluency: '' };

function page(ctx: TourContext, route: string, what: string): PageRef {
  const p = ctx.pages.get(route);
  if (p === undefined) throw new Error(`learning paths: ${what} ${route} is no page`);
  return p;
}

function bySlug(ctx: TourContext, slug: string): PageRef {
  for (const p of ctx.pages.values()) if (p.slug === slug) return p;
  throw new Error(`learning paths: no page "${slug}"`);
}

function suffix(id: string): string {
  return printSuffix({ id });
}

export function runsAsLine(r: RunsAs | undefined): string | null {
  if (r === undefined || r.names.length === 0) return null;
  return `**Runs as:** ${r.names.map((n) => escapeMdText(n)).join(', ')}.`;
}

export function renderTour(themeSlug: string, lp: LearningPaths, ctx: TourContext): string[] {
  const profile = lp.profiles.find((p) => p.id === themeSlug);
  if (profile === undefined) throw new Error(`learning paths: no profile "${themeSlug}"`);
  const theme = bySlug(ctx, themeSlug);
  const lines: string[] = [blockStamp(GENERATOR, LEARNING_PATHS_SRC, 'block')];
  for (const route of profile.stages) {
    const member = page(ctx, route, `a stage of ${themeSlug}`);
    const note = lp.notes[route]?.[themeSlug] ?? EMPTY;
    const link = `[${escapeMdText(note.heading ?? member.title)}](${relativeMd(theme.source, member.source)})`;
    lines.push('', `### ${link} ${suffix(`tour-${member.slug}`)}`);
    if (note.tour !== '') {
      lines.push('', guardTrailingBrace(note.tour));
    }
    const runs = runsAsLine(ctx.runsAs?.get(member.slug));
    if (runs !== null) lines.push('', runs);
  }
  return lines;
}

export function themesOf(route: string, lp: LearningPaths): Profile[] {
  const touring = lp.profiles.filter((p) => p.stages.includes(route));
  const noted = Object.keys(lp.notes[route] ?? {});
  const rank = (p: Profile): number => {
    const i = noted.indexOf(p.id);
    return i === -1 ? noted.length : i;
  };
  return touring.map((p, i) => ({ p, i })).sort((x, y) => rank(x.p) - rank(y.p) || x.i - y.i).map((x) => x.p);
}

export function renderFluency(route: string, lp: LearningPaths, ctx: TourContext): string[] {
  const self = page(ctx, route, 'the page');
  const items: string[] = [];
  for (const profile of themesOf(route, lp)) {
    const theme = bySlug(ctx, profile.id);
    const note = lp.notes[route]?.[profile.id] ?? EMPTY;
    const link = `[${escapeMdText(theme.title)}](${relativeMd(self.source, theme.source)})`;
    const text = guardTrailingBrace(`- ${link}${note.fluency === '' ? '' : ` — ${note.fluency}`}`);
    items.push(`${text} ${suffix(`fluency-${profile.id}`)}`);
  }
  const stamp = blockStamp(GENERATOR, LEARNING_PATHS_SRC, 'block');
  return items.length === 0 ? [stamp] : [stamp, '', ...items];
}
