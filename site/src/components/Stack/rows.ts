export interface SoldRow<Row> {
  patterns: Row[];
  cells: readonly string[];
}

interface Sold {
  cells: readonly string[];
  source?: { href: string } | undefined;
}

export function sameProductRows<Row extends Sold>(rows: readonly Row[]): SoldRow<Row>[] {
  const found = new Map<string, SoldRow<Row>>();
  for (const row of rows) {
    const key = JSON.stringify([row.source?.href ?? '', row.cells]);
    const sold = found.get(key);
    if (sold === undefined) found.set(key, { patterns: [row], cells: row.cells });
    else sold.patterns.push(row);
  }
  return [...found.values()];
}
