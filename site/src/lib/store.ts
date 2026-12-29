// What a reader's browser remembers for them, in one place: their favourites,
// the pages they have read, the pages they have practiced and the last page
// they opened.
//
// The favourites and practiced keys are the HTML site's (its favourites and
// progress scripts), so a reader who marked pages there finds them marked
// here. Each flag store is a flat JSON object of page slug to flag, read and written through
// the two functions below, which never throw: storage is off in some private
// modes and can hold anything, and a broken store must cost the reader nothing
// beyond the page's life: a refused write is kept in memory and read back.
//
// Favourites hold overrides only. A page's `favourite: true` in its frontmatter
// is the default, rendered into the markup as the toggle's starting state; the
// store names a slug only while the reader disagrees with that default, so a
// fresh browser sees the authored picks and re-picking them later moves every
// reader who never chose.

/** Favourite overrides: slug → the reader's choice, where it differs from the page's. */
export const FAVOURITES_KEY = 'kb-favourites-v1';

/** Practiced pages: slug → true. */
export const PRACTICED_KEY = 'elevation-map-progress-v1';

/** Read pages: slug → true. ReadState marks one when the reader reaches its end. */
export const READ_KEY = 'kb-read-v1';

/** The last page opened: one route and its title, never a list of visits. */
export const LAST_KEY = 'kb-last-v1';

export type Flags = Record<string, boolean>;

/**
 * Stores whose last write storage refused, per window: the page's copy of
 * record until a write succeeds. A store absent here is read from storage.
 */
const held = new WeakMap<Window, Map<string, Flags>>();

/** The store under `key`, or an empty one when storage is off, empty or holds no object. */
export function readFlags(view: Window, key: string): Flags {
  const kept = held.get(view)?.get(key);
  if (kept !== undefined) return { ...kept };
  try {
    const parsed: unknown = JSON.parse(view.localStorage.getItem(key) ?? '{}');
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Flags = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>))
      if (typeof v === 'boolean') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/**
 * Write the store under `key`. When storage refuses (private mode, quota), the
 * page keeps the store in memory and reads return it, so a mark holds until
 * the page closes; the next write storage accepts hands the store back to it.
 */
export function writeFlags(view: Window, key: string, flags: Flags): void {
  let keep = held.get(view);
  try {
    view.localStorage.setItem(key, JSON.stringify(flags));
    keep?.delete(key);
  } catch {
    if (keep === undefined) {
      keep = new Map();
      held.set(view, keep);
    }
    keep.set(key, { ...flags });
  }
}

/** The file Export writes and Import reads. */
export interface MarksFile {
  version: 2;
  favourites: Flags;
  practiced: Flags;
  read: Flags;
}

/** The three stores as the Export file holds them. */
export function exportMarks(view: Window): MarksFile {
  return {
    version: 2,
    favourites: readFlags(view, FAVOURITES_KEY),
    practiced: readFlags(view, PRACTICED_KEY),
    read: readFlags(view, READ_KEY),
  };
}

/** Is `value` a plain object whose every value is a boolean? */
function isFlags(value: unknown): value is Flags {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value as Record<string, unknown>).every((v) => typeof v === 'boolean')
  );
}

/** The slugs marked `true`, alone: in these stores a `false` is the absence of the mark. */
function onlyTrue(flags: Flags): Flags {
  return Object.fromEntries(Object.entries(flags).filter(([, on]) => on));
}

/**
 * The marks in an Export file's text, or null when it is not one (bad JSON,
 * wrong version or shape). A version 1 file has no read pages and still
 * imports, so a file a reader kept stays good.
 */
export function parseMarks(text: string): MarksFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const file = parsed as Record<string, unknown>;
  if (file['version'] !== 1 && file['version'] !== 2) return null;
  const read = file['version'] === 1 ? {} : file['read'];
  if (!isFlags(file['favourites']) || !isFlags(file['practiced']) || !isFlags(read)) return null;
  return {
    version: 2,
    favourites: { ...file['favourites'] },
    practiced: onlyTrue(file['practiced']),
    read: onlyTrue(read),
  };
}

/** Every store after the file's marks are added to the reader's: the file wins on a shared slug. */
export function mergeMarks(view: Window, file: MarksFile): void {
  writeFlags(view, FAVOURITES_KEY, { ...readFlags(view, FAVOURITES_KEY), ...file.favourites });
  writeFlags(view, PRACTICED_KEY, { ...readFlags(view, PRACTICED_KEY), ...file.practiced });
  writeFlags(view, READ_KEY, { ...readFlags(view, READ_KEY), ...file.read });
}

/** Forget every mark, and the last page opened. */
export function resetMarks(view: Window): void {
  writeFlags(view, FAVOURITES_KEY, {});
  writeFlags(view, PRACTICED_KEY, {});
  writeFlags(view, READ_KEY, {});
  try {
    view.localStorage.removeItem(LAST_KEY);
  } catch {
    /* storage is off: there was no last page to forget */
  }
}

/** Turn one page's mark on or off, read afresh so another module's or tab's marks survive. */
export function setFlag(view: Window, key: string, slug: string, on: boolean): void {
  const flags = readFlags(view, key);
  if (on) flags[slug] = true;
  else delete flags[slug];
  writeFlags(view, key, flags);
}

/** A page as the last-page store names it. */
export interface LastPage {
  /** Its route from the site root, `/a/b.html`. */
  route: string;
  title: string;
}

/** Remember the page being read. Storage that refuses costs only the reminder. */
export function writeLast(view: Window, page: LastPage): void {
  try {
    view.localStorage.setItem(LAST_KEY, JSON.stringify(page));
  } catch {
    /* no reminder on the home page */
  }
}

/**
 * The last page opened, or null. The route becomes a link's address, so only a
 * plain path to a page is accepted: anything can write to this storage.
 */
export function readLast(view: Window): LastPage | null {
  try {
    const page = JSON.parse(view.localStorage.getItem(LAST_KEY) ?? 'null') as LastPage | null;
    return page !== null &&
      typeof page.title === 'string' &&
      /^(?:\/[\w-]+)+\.html$/.test(page.route)
      ? { route: page.route, title: page.title }
      : null;
  } catch {
    return null;
  }
}

/** Is `slug` a favourite, given the page's own answer and the reader's overrides? */
export function isFavourite(slug: string, authored: boolean, overrides: Flags): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, slug)
    ? overrides[slug] === true
    : authored;
}

/** The overrides after the reader flips `slug`: back to the page's answer stores nothing. */
export function flipFavourite(slug: string, authored: boolean, overrides: Flags): Flags {
  const next = { ...overrides };
  const now = !isFavourite(slug, authored, overrides);
  if (now === authored) delete next[slug];
  else next[slug] = now;
  return next;
}
