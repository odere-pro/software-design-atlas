export const WORDS_PER_MINUTE = 220;

export function wordCount(body: string | undefined): number {
  const text = (body ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^([ \t]*)(`{3,}|~{3,})[\s\S]*?^\1\2[ \t]*$/gm, ' ')
    .replace(/\]\([^)]*\)/g, '] ')
    .replace(/\{#[^}]*\}/g, ' ')
    .replace(/<[^>]*>/g, ' ');
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) ?? []).length;
}

export function readingMinutes(body: string | undefined): number {
  return Math.max(1, Math.round(wordCount(body) / WORDS_PER_MINUTE));
}
