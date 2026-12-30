export const WIDE_FROM = 5;

export const isWide = (columns: number): boolean => columns >= WIDE_FROM;

export const nameOf = (
  table: { readonly caption: string; readonly number: number },
  word: string,
): string => {
  if (table.caption !== '') return table.caption;
  return table.number === 1 ? word : `${word} ${String(table.number)}`;
};
