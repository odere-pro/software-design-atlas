import { describe, expect, it } from 'vitest';

import { fixture } from './dom-fixture';
import {
  exportMarks,
  FAVOURITES_KEY,
  flipFavourite,
  isFavourite,
  LAST_KEY,
  mergeMarks,
  onMarksChange,
  parseMarks,
  PRACTICED_KEY,
  READ_KEY,
  readFlags,
  readLast,
  resetMarks,
  setFlag,
  writeFlags,
  writeLast,
} from './store';

const view = (): Window => fixture('').window as unknown as Window;

describe('readFlags and writeFlags', () => {
  it('keeps the published keys, so the marks of a reader survive', () => {
    expect([FAVOURITES_KEY, PRACTICED_KEY]).toEqual([
      'kb-favourites-v1',
      'elevation-map-progress-v1',
    ]);
  });

  it('round-trips a store, keeping only its true and false flags', () => {
    const w = view();
    writeFlags(w, PRACTICED_KEY, { a: true, b: false });
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true, b: false });
    w.localStorage.setItem(PRACTICED_KEY, JSON.stringify({ a: true, b: 'yes', c: 1 }));
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true });
  });

  it('reads an empty store from nothing, from text that is no JSON, and from JSON that is no object', () => {
    const w = view();
    expect(readFlags(w, 'nothing-here')).toEqual({});
    for (const raw of ['{', '[1,2]', 'null', '"text"']) {
      w.localStorage.setItem('k', raw);
      expect(readFlags(w, 'k'), raw).toEqual({});
    }
  });

  it('never throws when storage is off', () => {
    const off = {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    } as unknown as Window;
    expect(readFlags(off, 'k')).toEqual({});
    expect(() => writeFlags(off, 'k', { a: true })).not.toThrow();
  });
});

describe('favourites', () => {
  it("answers the page's own choice until the reader overrides it", () => {
    expect(isFavourite('a', true, {})).toBe(true);
    expect(isFavourite('a', false, {})).toBe(false);
    expect(isFavourite('a', true, { a: false })).toBe(false);
    expect(isFavourite('a', false, { a: true })).toBe(true);
  });

  it('stores an override only while the reader disagrees with the page, never on an inherited key', () => {
    expect(flipFavourite('a', true, {})).toEqual({ a: false });
    expect(flipFavourite('a', true, { a: false })).toEqual({});
    expect(flipFavourite('a', false, {})).toEqual({ a: true });
    expect(flipFavourite('b', false, { a: true })).toEqual({ a: true, b: true });
    expect(isFavourite('constructor', false, {})).toBe(false);
  });
});

describe('a refused write', () => {
  const refusing = (): Window => {
    const w = view();
    Object.defineProperty(w, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    return w;
  };

  it('is read back from memory for the life of the window', () => {
    const w = refusing();
    writeFlags(w, PRACTICED_KEY, { a: true });
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true });
    writeFlags(w, PRACTICED_KEY, { a: true, b: true });
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true, b: true });
    expect(readFlags(w, FAVOURITES_KEY)).toEqual({});
  });

  it('hands the store back to storage once a write is accepted', () => {
    const w = view();
    const real = w.localStorage;
    let fail = true;
    Object.defineProperty(w, 'localStorage', {
      value: {
        getItem: (k: string) => real.getItem(k),
        setItem: (k: string, v: string) => {
          if (fail) throw new Error('quota');
          real.setItem(k, v);
        },
      },
    });
    writeFlags(w, PRACTICED_KEY, { a: true });
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true });
    fail = false;
    writeFlags(w, PRACTICED_KEY, { b: true });
    real.setItem(PRACTICED_KEY, JSON.stringify({ c: true }));
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ c: true });
  });

  it('hands back a copy, so a caller cannot edit the held store', () => {
    const w = refusing();
    writeFlags(w, PRACTICED_KEY, { a: true });
    readFlags(w, PRACTICED_KEY)['z'] = true;
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ a: true });
  });
});

describe('the marks file', () => {
  it('exports the three stores under a version', () => {
    const w = view();
    writeFlags(w, FAVOURITES_KEY, { a: false, b: true });
    writeFlags(w, PRACTICED_KEY, { c: true });
    writeFlags(w, READ_KEY, { c: true, d: true });
    expect(exportMarks(w)).toEqual({
      version: 2,
      favourites: { a: false, b: true },
      practiced: { c: true },
      read: { c: true, d: true },
    });
  });

  it('parses its own export, and drops a practiced or read false', () => {
    const text = JSON.stringify({
      version: 2,
      favourites: { a: true },
      practiced: { b: true, c: false },
      read: { b: true, d: false },
    });
    expect(parseMarks(text)).toEqual({
      version: 2,
      favourites: { a: true },
      practiced: { b: true },
      read: { b: true },
    });
  });

  it('still reads a version 1 file, which has no read pages', () => {
    const text = JSON.stringify({ version: 1, favourites: { a: true }, practiced: { b: true } });
    expect(parseMarks(text)).toEqual({
      version: 2,
      favourites: { a: true },
      practiced: { b: true },
      read: {},
    });
  });

  it('rejects text that is no marks file', () => {
    for (const text of [
      '{',
      'null',
      '[]',
      '"x"',
      '{}',
      JSON.stringify({ version: 2, favourites: {}, practiced: {} }),
      JSON.stringify({ version: 2, favourites: {}, practiced: {}, read: { a: 1 } }),
      JSON.stringify({ version: 3, favourites: {}, practiced: {}, read: {} }),
      JSON.stringify({ version: 1, favourites: {} }),
      JSON.stringify({ version: 1, favourites: [], practiced: {} }),
      JSON.stringify({ version: 1, favourites: { a: 'yes' }, practiced: {} }),
      JSON.stringify({ version: 1, favourites: {}, practiced: null }),
    ])
      expect(parseMarks(text), text).toBeNull();
  });

  it("merges into the reader's marks, the file winning a shared slug, and resets them all", () => {
    const w = view();
    writeFlags(w, FAVOURITES_KEY, { a: true, b: true });
    writeFlags(w, PRACTICED_KEY, { p: true });
    writeFlags(w, READ_KEY, { p: true });
    writeLast(w, { route: '/a/b.html', title: 'B' });
    mergeMarks(w, {
      version: 2,
      favourites: { b: false, c: true },
      practiced: { q: true },
      read: { r: true },
    });
    expect(readFlags(w, READ_KEY)).toEqual({ p: true, r: true });
    expect(readFlags(w, FAVOURITES_KEY)).toEqual({ a: true, b: false, c: true });
    expect(readFlags(w, PRACTICED_KEY)).toEqual({ p: true, q: true });
    resetMarks(w);
    expect(readFlags(w, READ_KEY)).toEqual({});
    expect(readLast(w)).toBeNull();
    expect(readFlags(w, FAVOURITES_KEY)).toEqual({});
    expect(readFlags(w, PRACTICED_KEY)).toEqual({});
  });
});

describe('setFlag', () => {
  it('turns one page on and off and leaves the rest of the store alone', () => {
    const w = view();
    writeFlags(w, READ_KEY, { a: true });
    setFlag(w, READ_KEY, 'b', true);
    expect(readFlags(w, READ_KEY)).toEqual({ a: true, b: true });
    setFlag(w, READ_KEY, 'a', false);
    expect(readFlags(w, READ_KEY)).toEqual({ b: true });
  });
});

describe('the last page opened', () => {
  it('reads back the page that was written, and nothing before one was', () => {
    const w = view();
    expect(readLast(w)).toBeNull();
    writeLast(w, { route: '/patterns/caching/cdn.html', title: 'CDN' });
    expect(readLast(w)).toEqual({ route: '/patterns/caching/cdn.html', title: 'CDN' });
  });

  it('refuses a stored value that is no plain route to a page, since it becomes a link', () => {
    const w = view();
    for (const stored of [
      '{',
      '"x"',
      '[]',
      JSON.stringify({ route: 'javascript:alert(1)', title: 'x' }),
      JSON.stringify({ route: '//elsewhere.test/a.html', title: 'x' }),
      JSON.stringify({ route: '/../a.html', title: 'x' }),
      JSON.stringify({ route: '/a.html', title: 1 }),
    ]) {
      w.localStorage.setItem(LAST_KEY, stored);
      expect(readLast(w), stored).toBeNull();
    }
  });

  it('costs nothing but the reminder when storage is off', () => {
    const w = view();
    Object.defineProperty(w, 'localStorage', {
      get: () => {
        throw new Error('blocked');
      },
    });
    expect(() => writeLast(w, { route: '/a.html', title: 'A' })).not.toThrow();
    expect(readLast(w)).toBeNull();
    expect(() => resetMarks(w)).not.toThrow();
  });
});

describe('onMarksChange', () => {
  const shown = (w: Window, persisted: boolean): Event =>
    Object.assign(new (w as unknown as typeof globalThis).Event('pageshow'), { persisted });

  it('draws again when another tab writes a mark', () => {
    const w = view();
    let drawn = 0;
    onMarksChange(w, () => (drawn += 1));
    w.dispatchEvent(new (w as unknown as typeof globalThis).Event('storage'));
    expect(drawn).toBe(1);
  });

  it('draws again when Back shows a page that the browser kept, and not on a first show', () => {
    const w = view();
    let drawn = 0;
    onMarksChange(w, () => (drawn += 1));
    w.dispatchEvent(shown(w, false));
    expect(drawn).toBe(0);
    w.dispatchEvent(shown(w, true));
    expect(drawn).toBe(1);
  });
});
