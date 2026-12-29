// How long a page takes to read, from its markdown body.
//
// The count is of the words a reader reads in order: prose, lists and tables.
// A fenced block is left out, since a diagram or a code sketch is looked at
// rather than read through, and so are comments, link targets and markup.

/** Words a minute for technical prose: the low end of the usual 200 to 250. */
export const WORDS_PER_MINUTE = 220;

/** The words of a markdown body that a reader reads as text. */
export function wordCount(body: string | undefined): number {
  const text = (body ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^([ \t]*)(`{3,}|~{3,})[\s\S]*?^\1\2[ \t]*$/gm, ' ')
    .replace(/\]\([^)]*\)/g, '] ')
    .replace(/\{#[^}]*\}/g, ' ')
    .replace(/<[^>]*>/g, ' ');
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) ?? []).length;
}

/** The page's reading time in whole minutes, at least one. */
export function readingMinutes(body: string | undefined): number {
  return Math.max(1, Math.round(wordCount(body) / WORDS_PER_MINUTE));
}
