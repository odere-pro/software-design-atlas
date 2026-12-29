/**
 * The store lock: one writer at a time per vector store, through a file
 * beside it, `<store file>.lock`, holding the pid that took it. A reindex
 * (reindex.ts) and a `rag-sync` (sync.ts) take the same lock, so the two never
 * interleave their writes to one store.
 *
 * The lock is created with `wx` first, so of two takers only one wins. A lock
 * already there is stale when its pid names no live process (`kill(pid, 0)`
 * answers ESRCH; EPERM is a live process another user owns) or its file is
 * older than LOCK_STALE_MS, since a pid can be reused. A stale lock is
 * replaced by renaming a freshly written temporary file over it, never removed
 * and created again, so no taker ever sees the path empty and wins with it.
 * A lock whose pid cannot be read yet (its taker has created the file and not
 * written it) counts as held until it grows stale by age.
 *
 * A held lock is a ReindexRefusal starting with LOCK_HELD, which HTTP answers
 * 409. A lock that disappears while it is read is tried again a few times; no
 * ENOENT or EEXIST of the lock's own reaches the caller, and any other error
 * (a folder that cannot be written) does. Two takers of one stale lock at the
 * same instant can both replace it; the window is the time between reading
 * the stale lock and the rename.
 *
 * usage: const release = lockStore(storeFileOf(arg, root), root); try { ... } finally { release(); }
 */

import fs from 'node:fs';
import path from 'node:path';

import { KbError } from '../kb/corpus.js';

/** How old a lock file may grow before it is taken over whatever its pid, in milliseconds: one hour. */
export const LOCK_STALE_MS = 60 * 60 * 1000;

/** The words every refusal for a held lock starts with, which HTTP answers 409. */
export const LOCK_HELD = 'another reindex holds ';

/** How many times a lock that vanished while it was read is tried again before the call is refused. */
const LOCK_TRIES = 3;

/** A reindex the knowledge base or the store refuses: kb.mjs exit 1, MCP `isError`, HTTP 422 or 409. */
export class ReindexRefusal extends KbError {}

/** Whether a refusal's message is the lock's. */
export const isLockHeld = (message: string): boolean => message.startsWith(LOCK_HELD);

/** The lock file of a store file: beside it, with `.lock` added. */
export const lockFileOf = (storeFile: string): string => `${storeFile}.lock`;

/** The code of a Node error, or undefined for anything else thrown. */
const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;

/** Whether a process with `pid` runs: one another user owns answers EPERM, and counts. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return codeOf(e) === 'EPERM';
  }
}

/** Create `file` holding `text` only if it does not exist: true when created, false when it was there. */
function create(file: string, text: string): boolean {
  try {
    fs.writeFileSync(file, text, { flag: 'wx' });
    return true;
  } catch (e) {
    if (codeOf(e) !== 'EEXIST') throw e;
    return false;
  }
}

/** The lock as found: the pid text inside it ('' when unreadable or not yet written) and its age; null when it is gone. */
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

/** Whether a lock as found may be taken over: too old, or its pid names no live process. */
function isStale(held: { pid: string; age: number }): boolean {
  if (held.age > LOCK_STALE_MS) return true;
  return /^[1-9]\d*$/.test(held.pid) && !isAlive(Number(held.pid));
}

/** The function that lets the lock at `file` go: the file is removed only while it still holds this process's pid. */
function releaseOf(file: string): () => void {
  return () => {
    try {
      if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) fs.rmSync(file, { force: true });
    } catch {
      // A lock already gone needs no letting go.
    }
  };
}

/**
 * Take the lock at `file`, or refuse naming it as `shown`, relative to the
 * root: created with this process's pid when no other holds it, put in place
 * of a stale one by rename. Answers the function that lets it go.
 */
export function takeLock(file: string, shown: string, now: () => number = Date.now): () => void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mine = `${String(process.pid)}\n`;
  for (let tries = 0; tries < LOCK_TRIES; tries += 1) {
    if (create(file, mine)) return releaseOf(file);
    const held = holderOf(file, now());
    if (held === null) continue;
    if (!isStale(held)) throw new ReindexRefusal(`${LOCK_HELD}${shown} (pid ${held.pid === '' ? 'unknown' : held.pid}); try again when it finishes`);
    const temp = `${file}.${String(process.pid)}.tmp`;
    fs.writeFileSync(temp, mine);
    fs.renameSync(temp, file);
    return releaseOf(file);
  }
  throw new ReindexRefusal(`${LOCK_HELD}${shown} (pid released since); try again when it finishes`);
}

/** Take the lock of the store at `storeFile`, named in a refusal relative to `root`; answers the function that lets it go. */
export function lockStore(storeFile: string, root: string, now?: () => number): () => void {
  const lock = lockFileOf(storeFile);
  return takeLock(lock, path.relative(root, lock).split(path.sep).join('/'), now);
}
