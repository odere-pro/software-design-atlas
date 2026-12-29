import { describe, expect, it, vi } from 'vitest';

import type { PageRecord } from '../../../tools/src/kb/record';
import { factsOf } from './kb-facts';

vi.mock('./git-date', () => ({ lastModified: (source: string) => `date of ${source}` }));

describe('factsOf', () => {
  it('takes the facts of a page from its record, its date from its source and its trail from its area', () => {
    const record = {
      route: '/patterns/distributed/resilience/circuit-breaker.html',
      title: 'Circuit Breaker',
      description: 'd',
      area: 'distributed-resilience',
      status: 'draft',
      owner: 'o',
      tags: ['resilience'],
      aliases: ['CB'],
      solves: ['s'],
      kind: 'pattern',
      band: 'distributed',
      group: 'distributed-resilience',
      source: { path: 'docs/x.md', sha256: '' },
    } as unknown as PageRecord;
    const facts = factsOf(record);
    expect(facts).toMatchObject({
      status: 'draft',
      modified: 'date of docs/x.md',
      place: { kind: 'pattern', band: 'distributed', group: 'distributed-resilience' },
      aliases: ['CB'],
      solves: ['s'],
    });
    expect(facts.trail[0]).toEqual({ href: '/index.html', label: 'Home' });
    expect(facts.trail.at(-1)).toEqual({ href: null, label: 'Circuit Breaker' });
  });
});
