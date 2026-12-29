import fs from 'node:fs';
import path from 'node:path';

import { KbError } from '../kb/corpus.js';

export const LOCK_STALE_MS = 60 * 60 * 1000;

export const LOCK_BEAT_MS = LOCK_STALE_MS / 12;

export const GUARD_STALE_MS = 10_000;

export const LOCK_HELD = 'another reindex holds ';

const LOCK_TRIES = 3;

export class ReindexRefusal extends KbError {}

export const isLockHeld = (message: string): boolean => message.startsWith(LOCK_HELD);

export const lockFileOf = (storeFile: string): string => `${storeFile}.lock`;

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return codeOf(e) === 'EPERM';
  }
}

function create(file: string, text: string): boolean {
  try {
    fs.writeFileSync(file, text, { flag: 'wx' });
    return true;
  } catch (e) {
    if (codeOf(e) !== 'EEXIST') throw e;
    return false;
  }
}

function holderOf(file: string, now: number): { pid: string; age: number } | null {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (st === undefined) return null;
  try {
    return { pid: fs.readFileSync(file, 'utf8').trim(), age: now - st.mtimeMs };
  } catch (e) {
    if (codeOf(e) === 'ENOENT') return null;
    return { pid: '', age: now - st.mtimeMs };
  }
}

function isStale(holder: { pid: string; age: number }): boolean {
  if (holder.age > LOCK_STALE_MS) return true;
  return /^[1-9]\d*$/.test(holder.pid) && !isAlive(Number(holder.pid));
}

function ifMine(file: string, work: () => void): void {
  try {
    if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) work();
  } catch {
    return;
  }
}

function held(file: string, now: () => number): () => void {
  const beat = setInterval(() => {
    ifMine(file, () => {
      const at = new Date(now());
      fs.utimesSync(file, at, at);
    });
  }, LOCK_BEAT_MS);
  beat.unref();
  return () => {
    clearInterval(beat);
    ifMine(file, () => fs.rmSync(file, { force: true }));
  };
}

function takeOver(file: string, mine: string, now: () => number): boolean {
  const guard = `${file}.takeover`;
  if (!create(guard, mine)) {
    const other = holderOf(guard, now());
    if (other !== null && other.age > GUARD_STALE_MS) fs.rmSync(guard, { force: true });
    return false;
  }
  try {
    const holder = holderOf(file, now());
    if (holder === null || !isStale(holder)) return false;
    const temp = `${file}.${String(process.pid)}.tmp`;
    fs.writeFileSync(temp, mine);
    fs.renameSync(temp, file);
    return true;
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

export function takeLock(file: string, shown: string, now: () => number = Date.now): () => void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mine = `${String(process.pid)}\n`;
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    if (create(file, mine)) return held(file, now);
    const holder = holderOf(file, now());
    if (holder === null) continue;
    if (!isStale(holder)) throw new ReindexRefusal(`${LOCK_HELD}${shown} (pid ${holder.pid === '' ? 'unknown' : holder.pid}); try again when it finishes`);
    if (takeOver(file, mine, now)) return held(file, now);
  }
  throw new ReindexRefusal(`${LOCK_HELD}${shown} (pid released since); try again when it finishes`);
}

export function lockStore(storeFile: string, root: string, now?: () => number): () => void {
  const lock = lockFileOf(storeFile);
  return takeLock(lock, path.relative(root, lock).split(path.sep).join('/'), now);
}
