import type { SearchPage, SearchPayload } from '../../../../tools/src/lib/site-search';
import { marksIn, tally, tallyText } from '../../lib/progress';
import {
  exportMarks,
  FAVOURITES_KEY,
  mergeMarks,
  onMarksChange,
  parseMarks,
  PRACTICED_KEY,
  READ_KEY,
  readFlags,
  resetMarks,
  setFlag,
} from '../../lib/store';

export const EXPORT_FILE = 'kb-marks.json';

const KEYS = { favourite: FAVOURITES_KEY, practiced: PRACTICED_KEY, read: READ_KEY } as const;

const slugOf = (route: string): string => (route.split('/').pop() ?? '').replace(/\.html$/, '');

const isAtlasPage = (page: SearchPage): boolean =>
  page.kind !== 'reference' && page.kind !== 'map' && page.route.split('/').length > 2;

export async function bindMarks(
  view: Window,
  get: (address: string) => Promise<Pick<Response, 'ok' | 'json'>> = (address) => fetch(address),
): Promise<void> {
  const doc = view.document;
  const root = doc.querySelector<HTMLElement>('[data-marks]');
  const index = root?.dataset['marks'];
  if (!root || index === undefined) return;
  const base = index.replace(/[^/]*$/, '');
  const message = root.querySelector<HTMLElement>('[data-marks-message]');
  const say = (text: string): void => {
    if (message !== null) message.textContent = text;
  };

  const copy = (template: string): HTMLElement => {
    const row = root.querySelector<HTMLTemplateElement>(`template[${template}]`)?.content
      .firstElementChild;
    if (!row) throw new Error(`the marks page has no template ${template}`);
    return doc.importNode(row, true) as HTMLElement;
  };

  const textRow = (text: string): HTMLElement => {
    const row = doc.createElement('li');
    row.textContent = text;
    return row;
  };

  const fill = (name: string, rows: HTMLElement[]): void => {
    const list = root.querySelector<HTMLElement>(`[data-marks-list='${name}']`);
    list?.replaceChildren(...(rows.length > 0 ? rows : [textRow(list.dataset['empty'] ?? '')]));
  };

  const pageRow = (page: SearchPage): HTMLElement => {
    const row = copy('data-marks-row');
    const link = row.querySelector('a');
    const shelf = row.querySelector('span');
    if (link !== null) {
      link.href = `${base}${page.route.slice(1)}`;
      link.textContent = page.title;
    }
    if (shelf !== null) shelf.textContent = page.categories[0] ?? '';
    return row;
  };

  const goneRow = (slug: string, sets: readonly string[]): HTMLElement => {
    const row = copy('data-marks-gone');
    const name = row.querySelector('span');
    const button = row.querySelector('button');
    if (name !== null) name.textContent = `${slug} (${sets.join(', ')})`;
    if (button !== null) {
      button.dataset['marksRemove'] = slug;
      button.setAttribute('aria-label', `Remove ${slug}`);
    }
    return row;
  };

  let pages: Map<string, SearchPage>;

  const draw = (): void => {
    const own = (key: string): string[] =>
      Object.entries(readFlags(view, key)).flatMap(([slug, on]) => (on ? [slug] : []));
    const rowsOf = (slugs: readonly string[]): HTMLElement[] =>
      slugs
        .flatMap((slug) => pages.get(slug) ?? [])
        .sort((a, b) => a.title.localeCompare(b.title))
        .map(pageRow);

    const shelves = new Map<string, string[]>();
    for (const [slug, page] of pages) {
      const shelf = page.categories[0];
      if (shelf === undefined || !isAtlasPage(page)) continue;
      shelves.set(shelf, [...(shelves.get(shelf) ?? []), slug]);
    }
    const markOf = marksIn(view);
    fill(
      'progress',
      [['All pages', [...shelves.values()].flat()] as const, ...shelves].map(([label, slugs]) =>
        textRow(`${label}: ${tallyText(tally(slugs, markOf))}`),
      ),
    );

    const overrides = readFlags(view, FAVOURITES_KEY);
    const marked = {
      favourite: own(FAVOURITES_KEY),
      practiced: own(PRACTICED_KEY),
      read: own(READ_KEY),
    };
    fill('favourites', rowsOf(marked.favourite));
    fill('practiced', rowsOf(marked.practiced));
    fill('read', rowsOf(marked.read));
    fill(
      'suggested',
      rowsOf(
        [...pages].flatMap(([slug, page]) =>
          page.favourite === true && overrides[slug] === undefined ? [slug] : [],
        ),
      ),
    );

    const gone = new Map<string, string[]>();
    for (const [set, slugs] of Object.entries(marked))
      for (const slug of slugs)
        if (!pages.has(slug)) gone.set(slug, [...(gone.get(slug) ?? []), set]);
    fill(
      'gone',
      [...gone].map(([slug, sets]) => goneRow(slug, sets)),
    );
    const section = doc.getElementById('gone');
    if (section) section.hidden = gone.size === 0;
  };

  try {
    const answer = await get(index);
    if (!answer.ok) throw new Error(`no search index at ${index}`);
    const payload = (await answer.json()) as SearchPayload;
    pages = new Map(payload.pages.map((page) => [slugOf(page.route), page]));
  } catch {
    say('The list of pages did not load. Load this page again to see your marks.');
    return;
  }
  draw();

  root.querySelector('[data-marks-export]')?.addEventListener('click', () => {
    const file = new Blob([`${JSON.stringify(exportMarks(view), null, 2)}\n`], {
      type: 'application/json',
    });
    const link = doc.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = EXPORT_FILE;
    link.click();
    view.setTimeout(() => URL.revokeObjectURL(link.href), 0);
    say(`The marks are in the file ${EXPORT_FILE}.`);
  });

  doc.getElementById('clear-marks')?.addEventListener('confirm', () => {
    resetMarks(view);
    draw();
    say('This browser has no marks now.');
  });

  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-marks-remove]');
    const slug = button?.dataset['marksRemove'];
    if (slug === undefined || slug === '') return;
    for (const key of Object.values(KEYS)) setFlag(view, key, slug, false);
    draw();
    say(`The marks of ${slug} are gone.`);
  });

  const field = root.querySelector<HTMLInputElement>("input[type='file']");
  field?.addEventListener('change', () => {
    const file = field.files?.[0];
    if (file === undefined) return;
    file.text().then(
      (text) => {
        const marks = parseMarks(text);
        field.value = '';
        if (marks === null) {
          say(
            `${file.name} is not a file of marks from this site. Choose a file that Export the marks made.`,
          );
          return;
        }
        mergeMarks(view, marks);
        draw();
        say(`The marks of ${file.name} are in this browser now.`);
      },
      () => say(`The browser did not read ${file.name}. Choose the file again.`),
    );
  });

  onMarksChange(view, draw);
}
