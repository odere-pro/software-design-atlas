import { describe, expect, it } from 'vitest';

import { sameProductRows } from './rows';

const row = (id: string, cells: string[], href?: string) => ({
  id,
  cells,
  ...(href === undefined ? {} : { source: { href } }),
});

describe('sameProductRows', () => {
  it('puts the patterns with the same products from the same capability in 1 row', () => {
    const rows = [
      row('breaker', ['Mesh', 'Istio'], '/capabilities/service-mesh.html'),
      row('gateway', ['API Gateway', 'Kong'], '/capabilities/api-gateway.html'),
      row('retry', ['Mesh', 'Istio'], '/capabilities/service-mesh.html'),
    ];
    const sold = sameProductRows(rows);
    expect(sold.map(({ patterns }) => patterns.map(({ id }) => id))).toEqual([
      ['breaker', 'retry'],
      ['gateway'],
    ]);
    expect(sold[0]?.cells).toEqual(['Mesh', 'Istio']);
  });

  it('keeps 2 rows apart when the capability differs or a row has none', () => {
    const rows = [
      row('a', ['Mesh'], '/capabilities/service-mesh.html'),
      row('b', ['Mesh'], '/capabilities/load-balancer.html'),
      row('c', ['Mesh']),
    ];
    expect(sameProductRows(rows).map(({ patterns }) => patterns.length)).toEqual([1, 1, 1]);
  });

  it('gives no row for no pattern', () => {
    expect(sameProductRows([])).toEqual([]);
  });
});
