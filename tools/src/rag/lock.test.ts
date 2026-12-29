/**
 * The store lock (tools/src/rag/lock.ts) in a sandbox: a free lock is taken
 * and let go; a lock a live process holds is a refusal naming it, EPERM
 * counting as live; a lock whose pid is dead, or older than LOCK_STALE_MS, is
 * taken over by rename; a pid not yet written or unreadable holds the lock
 * until it ages; a lock that vanishes while it is read is tried again, and
 * one that keeps vanishing is refused; letting go removes only a lock that
 * still holds this pid; and an error other than the lock's own goes through.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { isLockHeld, LOCK_HELD, LOCK_STALE_MS, lockFileOf, lockStore, ReindexRefusal, takeLock } from './lock.js';

const LOCK = 'tmp/rag.json.lock';
const MINE = `${String(process.pid)}\n`;

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
});
afterEach(() => {
  vi.restoreAllMocks();
  sb.cleanup();
});

/** Take the sandbox's lock, named as LOCK, `now` the clock. */
const take = (now?: () => number): (() => void) => takeLock(path.join(sb.dir, LOCK), LOCK, now);

/** The refusal taking the lock answers, as its message. */
const refusal = (): string => {
  let caught: unknown = null;
  try {
    take();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(ReindexRefusal);
  return (caught as Error).message;
};

/** An error carrying a Node error code. */
const coded = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

/** No temporary file of a takeover is left beside the lock. */
const noTemp = (): void => {
  expect(fs.readdirSync(path.join(sb.dir, 'tmp'))).toEqual(['rag.json.lock']);
};

describe('takeLock', () => {
  it('takes a free lock with this pid, making its folder, and lets it go', () => {
    const release = take();
    expect(sb.read(LOCK)).toBe(MINE);
    release();
    expect(sb.exists(LOCK)).toBe(false);
    // Letting go of a lock already gone is no error.
    release();
  });

  it('refuses a lock a live process holds, naming it and its pid, and leaves it', () => {
    sb.write(LOCK, MINE);
    const held = refusal();
    expect(held).toBe(`${LOCK_HELD}${LOCK} (pid ${String(process.pid)}); try again when it finishes`);
    expect(isLockHeld(held)).toBe(true);
    expect(isLockHeld('unknown id: x')).toBe(false);
    expect(sb.read(LOCK)).toBe(MINE);
  });

  it('counts a process another user owns as live', () => {
    sb.write(LOCK, '4242\n');
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw coded('EPERM');
    });
    expect(refusal()).toContain('(pid 4242)');
  });

  it('takes over a lock whose pid is dead, by rename, leaving no temporary file', () => {
    sb.write(LOCK, '4242\n');
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw coded('ESRCH');
    });
    const release = take();
    expect(sb.read(LOCK)).toBe(MINE);
    noTemp();
    release();
    expect(sb.exists(LOCK)).toBe(false);
  });

  it('takes over a lock older than LOCK_STALE_MS whatever its pid', () => {
    sb.write(LOCK, MINE.replace(/\d+/, '1'));
    take(() => Date.now() + LOCK_STALE_MS + 60_000);
    expect(sb.read(LOCK)).toBe(MINE);
    noTemp();
  });

  it('holds a lock whose pid is not yet written, or is not a pid, until it ages', () => {
    sb.write(LOCK, '');
    expect(refusal()).toContain('(pid unknown)');
    sb.write(LOCK, 'abc\n');
    expect(refusal()).toContain('(pid abc)');
    take(() => Date.now() + LOCK_STALE_MS + 60_000);
    expect(sb.read(LOCK)).toBe(MINE);
  });

  it('holds a lock it cannot read, naming no pid', () => {
    sb.write(LOCK, '4242\n');
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((...a: Parameters<typeof read>) => {
      if (String(a[0]).endsWith('.lock')) throw coded('EACCES');
      return read(...a);
    });
    expect(refusal()).toContain('(pid unknown)');
  });

  it('tries again when the lock vanishes while it is read, and takes it', () => {
    sb.write(LOCK, '4242\n');
    vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
      fs.rmSync(path.join(sb.dir, LOCK));
      throw coded('ENOENT');
    });
    take();
    expect(sb.read(LOCK)).toBe(MINE);
  });

  it('refuses a lock that keeps vanishing between the create and the look', () => {
    const write = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((...a: Parameters<typeof write>) => {
      if ((a[2] as { flag?: string } | undefined)?.flag === 'wx') throw coded('EEXIST');
      write(...a);
    });
    expect(refusal()).toBe(`${LOCK_HELD}${LOCK} (pid released since); try again when it finishes`);
  });

  it('lets go only of a lock that still holds this pid', () => {
    const release = take();
    sb.write(LOCK, '1\n');
    release();
    expect(sb.read(LOCK)).toBe('1\n');
  });

  it('lets an error other than the lock\'s own through', () => {
    const dir = path.join(sb.dir, 'locked');
    fs.mkdirSync(dir);
    fs.chmodSync(dir, 0o500);
    try {
      expect(() => takeLock(path.join(dir, 'x.lock'), 'locked/x.lock')).toThrow(/EACCES|EPERM/);
    } finally {
      fs.chmodSync(dir, 0o700);
    }
  });
});

describe('lockStore', () => {
  it('locks the file beside the store, named relative to the root', () => {
    const store = path.join(sb.dir, 'tmp', 'rag.json');
    expect(lockFileOf(store)).toBe(`${store}.lock`);
    const release = lockStore(store, sb.dir);
    expect(sb.read(LOCK)).toBe(MINE);
    expect(() => lockStore(store, sb.dir)).toThrow(`${LOCK_HELD}${LOCK} (pid ${String(process.pid)})`);
    release();
    expect(sb.exists(LOCK)).toBe(false);
  });
});
