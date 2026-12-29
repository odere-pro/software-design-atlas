/**
 * Examples stay on their page: every KB page but a theme carries an examples
 * block or a use-cases block, and what those blocks say belongs to the page
 * they sit on and not to a neighbour. The blocks are written in batches from a
 * page's own prose, and a batch that mixes pages up leaves an item on the
 * wrong page, where it reads well and teaches the wrong idea.
 *
 * Two signals catch a misplaced item, and a missing block is the third
 * finding:
 *
 *   no block    the page has neither `## Examples` nor `## Use cases`
 *   shared lead an item lead (`- **lead**`), lower-cased, also leads an item
 *               on an earlier page in structure order
 *   low overlap under MIN_OVERLAP of the blocks' content words appear in the
 *               rest of the page's own prose
 *
 * A content word is a run of letters longer than three, lower-cased, that is
 * not in STOP; code fences are dropped first, so a sketch's identifiers count
 * for neither side. A block runs from its `##` heading to the next `##`
 * heading or the end of the page.
 *
 * A shared lead names both pages and both pages' overlap, so the reader sees
 * which side the item drifted from. ALLOWED_LEADS lists the pairs read by hand
 * and found honest, and matches the lead and the unordered pair of ids
 * together: the same lead on a third page is still a finding.
 *
 * Pages are listed as kb.mjs lists them, from the structure file and the
 * content model in-process (`readPages` in tools/src/kb/corpus.ts). A row
 * whose file is missing is skipped: the frontmatter and page-shape gates own
 * that finding.
 *
 * Usage: check-kb-examples   (no arguments)   (0 pass · 1 findings · 2 misuse)
 */

import fs from 'node:fs';
import path from 'node:path';

import { KbError, readModel, readPages, type Page } from '../kb/corpus.js';
import { main, type GateContext, type GateSpec } from '../lib/gate.js';

export const NAME = 'kb-examples';

/** The kind that carries neither block: a theme is a tour, not an idea applied. */
export const SKIPPED_KIND = 'theme';

/** The share of the blocks' content words the rest of the page must also use. */
export const MIN_OVERLAP = 0.45;

/** A content word is longer than this many letters. */
export const MIN_WORD = 3;

/** Words too common to say whose page a sentence belongs to. */
export const STOP: ReadonlySet<string> = new Set(
  'the a an and or of to in on for with by from at as is are was were be been it its this that these those you your we our they their one two not no so than then when while which who what where into over under out up down off more most less least very can could should would may might must will just only also such each every any all some both either neither same other another much many few how why if else does did do done has have had having get gets got make makes made use uses used using'.split(
    ' ',
  ),
);

/**
 * Shared leads checked by hand: each pair of pages honestly shares the
 * situation the lead names, so the item belongs on both and the match is a
 * coincidence, not a misplaced item. Add a pair only after reading both pages.
 */
export const ALLOWED_LEADS: readonly { readonly lead: string; readonly pages: readonly [string, string] }[] = [
  { lead: 'work handed to a thread pool', pages: ['future-promise', 'command'] },
  { lead: 'acknowledging before the flush', pages: ['batching', 'write-ahead-log'] },
  { lead: 'feature flags checked on every request', pages: ['in-process-cache', 'copy-on-write'] },
  { lead: 'selling the last unit', pages: ['race-condition', 'conditional-write'] },
  { lead: 'an interface with one implementation', pages: ['open-closed', 'yagni'] },
  { lead: 'a read-heavy service in front of a database.', pages: ['key-value-stores', 'design-distributed-cache'] },
];

/** Whether the allowlist excuses `lead` on the two pages, in either order. */
export function allowed(lead: string, a: string, b: string): boolean {
  return ALLOWED_LEADS.some((e) => e.lead === lead && ((e.pages[0] === a && e.pages[1] === b) || (e.pages[0] === b && e.pages[1] === a)));
}

/** The content words of a text, fences dropped. */
export function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/```[\s\S]*?```/g, ' ')
      .split(/[^a-z]+/)
      .filter((w) => w.length > MIN_WORD && !STOP.has(w)),
  );
}

/** One block found by its heading: its text and the 1-based line it starts on. */
export interface Block {
  readonly text: string;
  readonly line: number;
}

/** The block under `## <heading>`, up to the next `##` heading or the end, or null. */
export function blockOf(md: string, heading: string): Block | null {
  const m = new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, 'm').exec(md);
  if (m === null) return null;
  return { text: m[0], line: md.slice(0, m.index).split('\n').length };
}

/** What one page's examples and use cases are, measured against the rest of the page. */
export interface Measured {
  /** Share of the blocks' content words the rest of the page uses, 0 to 1. */
  readonly overlap: number;
  /** The line the first block starts on. */
  readonly line: number;
  /** Each item lead, lower-cased, with its line. */
  readonly leads: readonly { readonly lead: string; readonly line: number }[];
}

/** Measure a page, or null when it has neither block. */
export function measure(md: string): Measured | null {
  const blocks = [blockOf(md, 'Examples'), blockOf(md, 'Use cases')].filter((b): b is Block => b !== null);
  const first = blocks[0];
  if (first === undefined) return null;
  let body = md;
  for (const b of blocks) body = body.replace(b.text, '');
  const own = contentWords(body);
  const words = contentWords(blocks.map((b) => b.text).join('\n'));
  const shared = [...words].filter((w) => own.has(w)).length;
  const leads = blocks.flatMap((b) =>
    [...b.text.matchAll(/^- \*\*([^*]+)\*\*/gm)].map((m) => ({
      lead: (m[1] as string).trim().toLowerCase(),
      line: b.line + b.text.slice(0, m.index).split('\n').length - 1,
    })),
  );
  return { overlap: shared / Math.max(1, words.size), line: first.line, leads };
}

const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

export const spec: GateSpec = {
  name: NAME,
  usage: 'usage: check-kb-examples   (no arguments)',
  run(ctx: GateContext): string {
    let pages: Page[];
    try {
      pages = readPages(ctx.root, readModel(ctx.root));
    } catch (e) {
      if (!(e instanceof KbError)) throw e;
      ctx.failLine(`the pages cannot be listed: ${e.message}`);
      return '';
    }
    const holders = new Map<string, { id: string; source: string }[]>();
    const overlapOf = new Map<string, number>();
    let measured = 0;
    let excused = 0;
    for (const p of pages) {
      if (p.kind === SKIPPED_KIND) continue;
      const abs = path.join(ctx.root, p.source);
      if (!fs.existsSync(abs)) continue;
      measured += 1;
      const m = measure(fs.readFileSync(abs, 'utf8'));
      if (m === null) {
        ctx.fail(p.source, `${p.slug}: has neither an examples nor a use-cases block`);
        continue;
      }
      overlapOf.set(p.slug, m.overlap);
      if (m.overlap < MIN_OVERLAP) {
        ctx.fail(p.source, `${p.slug}: ${pct(m.overlap)} of the examples' and use cases' words appear in the rest of the page, under ${pct(MIN_OVERLAP)}`, m.line);
      }
      for (const { lead, line } of m.leads) {
        const before = holders.get(lead) ?? [];
        for (const other of before) {
          if (other.id === p.slug) continue;
          if (allowed(lead, p.slug, other.id)) {
            excused += 1;
            continue;
          }
          ctx.fail(
            p.source,
            `${p.slug}: lead "${lead}" is also on ${other.id} (${other.source}) — overlap ${pct(m.overlap)} here, ${pct(overlapOf.get(other.id) as number)} there`,
            line,
          );
        }
        if (!before.some((o) => o.id === p.slug)) holders.set(lead, [...before, { id: p.slug, source: p.source }]);
      }
    }
    return `[${NAME}] ${String(measured)} pages keep their examples and use cases on their own page (${String(excused)} shared leads allowed by hand)`;
  },
};

main(spec, import.meta.url);
