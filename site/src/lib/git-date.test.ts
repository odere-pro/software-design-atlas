import { describe, expect, it } from 'vitest';

import { dateReader, lastModified, newestDates, type Git } from './git-date';

const LOG =
  '\u00002026-09-24T10:00:00+02:00\n\ndocs/hazards/god-object.md\n' +
  '\u00002026-01-02T03:04:05+00:00\n\ndocs/hazards/god-object.md\ndocs/patterns/caching/cache-aside.md\n';

function fakeGit(log: string | null) {
  const calls: { args: string; cwd: string }[] = [];
  const git: Git = (args, cwd) => {
    calls.push({ args: args.join(' '), cwd });
    return log;
  };
  return { git, calls };
}

describe('newestDates', () => {
  it('gives each file the first date the newest-first log names it under', () => {
    expect(newestDates(LOG)).toEqual(
      new Map([
        ['docs/hazards/god-object.md', '2026-09-24T10:00:00+02:00'],
        ['docs/patterns/caching/cache-aside.md', '2026-01-02T03:04:05+00:00'],
      ]),
    );
    expect(newestDates('')).toEqual(new Map());
  });
});

describe('dateReader', () => {
  it('asks git one time for all the pages, at the root it is given', () => {
    const { git, calls } = fakeGit(LOG);
    const read = dateReader(git, () => '/repo');
    expect(read('docs/hazards/god-object.md')).toBe('2026-09-24T10:00:00+02:00');
    expect(read('docs/patterns/caching/cache-aside.md')).toBe('2026-01-02T03:04:05+00:00');
    expect(read('docs/never/was.md')).toBeNull();
    expect(calls).toEqual([{ args: 'log --format=%x00%cI --name-only -- docs', cwd: '/repo' }]);
  });

  it('gives no date when git does not run', () => {
    expect(dateReader(fakeGit(null).git, () => '/repo')('docs/hazards/god-object.md')).toBeNull();
  });

  it('asks git nothing for a page with no source', () => {
    const { git, calls } = fakeGit(LOG);
    expect(dateReader(git, () => '/repo')(null)).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('lastModified', () => {
  it('reads the commit date of a real page', () => {
    expect(lastModified('docs/hazards/god-object.md')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('gives no date when the folder is no repository', () => {
    expect(dateReader(undefined, () => '/nowhere')('docs/hazards/god-object.md')).toBeNull();
  });
});
