export const FAVOURITES_KEY = 'kb-favourites-v1';

export const PRACTICED_KEY = 'elevation-map-progress-v1';

export const READ_KEY = 'kb-read-v1';

export const LAST_KEY = 'kb-last-v1';

export type Flags = Record<string, boolean>;

function attempt(action: () => void): boolean {
  try {
    action();
    return true;
  } catch {
    return false;
  }
}

const held = new WeakMap<Window, Map<string, Flags>>();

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

export function onMarksChange(view: Window, draw: () => void): void {
  view.addEventListener('storage', draw);
  view.addEventListener('pageshow', (event) => {
    if (event.persisted) draw();
  });
}

export interface MarksFile {
  version: 2;
  favourites: Flags;
  practiced: Flags;
  read: Flags;
}

export function exportMarks(view: Window): MarksFile {
  return {
    version: 2,
    favourites: readFlags(view, FAVOURITES_KEY),
    practiced: readFlags(view, PRACTICED_KEY),
    read: readFlags(view, READ_KEY),
  };
}

function isFlags(value: unknown): value is Flags {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value as Record<string, unknown>).every((v) => typeof v === 'boolean')
  );
}

function onlyTrue(flags: Flags): Flags {
  return Object.fromEntries(Object.entries(flags).filter(([, on]) => on));
}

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

export function mergeMarks(view: Window, file: MarksFile): void {
  writeFlags(view, FAVOURITES_KEY, { ...readFlags(view, FAVOURITES_KEY), ...file.favourites });
  writeFlags(view, PRACTICED_KEY, { ...readFlags(view, PRACTICED_KEY), ...file.practiced });
  writeFlags(view, READ_KEY, { ...readFlags(view, READ_KEY), ...file.read });
}

export function resetMarks(view: Window): void {
  writeFlags(view, FAVOURITES_KEY, {});
  writeFlags(view, PRACTICED_KEY, {});
  writeFlags(view, READ_KEY, {});
  attempt(() => view.localStorage.removeItem(LAST_KEY));
}

export function setFlag(view: Window, key: string, slug: string, on: boolean): void {
  const flags = readFlags(view, key);
  if (on) flags[slug] = true;
  else delete flags[slug];
  writeFlags(view, key, flags);
}

export interface LastPage {
  route: string;
  title: string;
}

export function writeLast(view: Window, page: LastPage): boolean {
  return attempt(() => view.localStorage.setItem(LAST_KEY, JSON.stringify(page)));
}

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

export function isFavourite(slug: string, authored: boolean, overrides: Flags): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, slug)
    ? overrides[slug] === true
    : authored;
}

export function flipFavourite(slug: string, authored: boolean, overrides: Flags): Flags {
  const next = { ...overrides };
  const now = !isFavourite(slug, authored, overrides);
  if (now === authored) delete next[slug];
  else next[slug] = now;
  return next;
}
