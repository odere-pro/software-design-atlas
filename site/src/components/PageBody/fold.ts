export const FOLD_FROM = 31;

export const linesOf = (code: string): number => (code === '' ? 0 : code.split('\n').length);

export const isLong = (code: string): boolean => linesOf(code) >= FOLD_FROM;

export const foldLabel = (code: string, language: string | undefined): string => {
  const lines = `${String(linesOf(code))} lines`;
  return `Show the code: ${language === undefined ? lines : `${lines} of ${language}`}`;
};
