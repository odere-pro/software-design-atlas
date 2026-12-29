import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeSandbox, type Sandbox } from '../lib/sandbox.js';
import { GUARD_STALE_MS, isLockHeld, LOCK_BEAT_MS, LOCK_HELD, LOCK_STALE_MS, lockFileOf, lockStore, ReindexRefusal, takeLock } from './lock.js';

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

const take = (now?: () => number): (() => void) => takeLock(path.join(sb.dir, LOCK), LOCK, now);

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

const coded = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

const noTemp = (): void => {
  expect(fs.readdirSync(path.join(sb.dir, 'tmp'))).toEqual(['rag.json.lock']);
};

describe('takeLock', () => {
  it('takes a free lock with this pid, making its folder, and lets it go', () => {
    const release = take();
    expect(sb.read(LOCK)).toBe(MINE);
    release();
    expect(sb.exists(LOCK)).toBe(false);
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

  it('leaves a stale lock to the process that took it over first', () => {
    sb.write(LOCK, '4242\n');
    vi.spyOn(process, 'kill').mockImplementationOnce(() => {
      sb.write(LOCK, `${String(process.ppid)}\n`);
      throw coded('ESRCH');
    });
    expect(refusal()).toContain(`(pid ${String(process.ppid)})`);
    expect(sb.read(LOCK)).toBe(`${String(process.ppid)}\n`);
    noTemp();
  });

  it('refuses while another process is taking the stale lock over, and drops a guard that one left behind', () => {
    const dead = (): void => {
      sb.write(LOCK, '4242\n');
      sb.write(`${LOCK}.takeover`, '4243\n');
    };
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw coded('ESRCH');
    });
    dead();
    refusal();
    expect(sb.read(LOCK)).toBe('4242\n');
    take(() => Date.now() + GUARD_STALE_MS + 1000);
    expect(sb.read(LOCK)).toBe(MINE);
    noTemp();
  });

  it('keeps a lock young while its holder runs, however long that is, and stops once it is let go', () => {
    vi.useFakeTimers();
    try {
      const release = take();
      const file = path.join(sb.dir, LOCK);
      vi.advanceTimersByTime(3 * LOCK_STALE_MS);
      expect(Date.now() - fs.statSync(file).mtimeMs).toBeLessThanOrEqual(LOCK_BEAT_MS);
      expect(() => take(Date.now)).toThrow(LOCK_HELD);
      sb.write(LOCK, '1\n');
      const { mtimeMs } = fs.statSync(file);
      vi.advanceTimersByTime(LOCK_BEAT_MS);
      expect(fs.statSync(file).mtimeMs).toBe(mtimeMs);
      sb.write(LOCK, MINE);
      release();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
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
