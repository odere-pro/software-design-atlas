import type { SearchGroup } from '@odere-pro/ui-components-kit-core';

import {
  matchTerms,
  searchPages,
  type SearchPage,
  type SearchPayload,
} from '../../../../tools/src/lib/site-search';

const PAGE_ICON = 'document';
const TERM_ICON = 'book_open';

export const RESULT_ICONS = [PAGE_ICON, TERM_ICON] as const;

export const SEARCH_ID = 'site-search';

export const SHOWN = 30;

const KIND_WORDS: ReadonlySet<string> = new Set([
  'pattern',
  'hazard',
  'case study',
  'theme',
  'principle',
  'capability',
  'comparison',
]);

export function kindOf(page: SearchPage): string | undefined {
  const last = page.categories.at(-1);
  return last !== undefined && KIND_WORDS.has(last) ? last : undefined;
}

export function groupsFor(
  query: string,
  payload: SearchPayload,
  hrefOf: (route: string) => string,
): SearchGroup[] {
  const pages = searchPages(query, payload.pages, payload.tagLabels).slice(0, SHOWN);
  const { exact, loose } = matchTerms(query, payload.terms);
  return [
    {
      label: 'Pages',
      items: pages.map(({ page }) => {
        const kind = kindOf(page);
        return {
          label: page.title,
          href: hrefOf(page.route),
          icon: PAGE_ICON,
          context: page.description,
          ...(kind === undefined ? {} : { endText: kind }),
        };
      }),
    },
    {
      label: 'Terms',
      items: [...exact, ...loose].slice(0, 5).map((term) => ({
        label: term.term,
        value: term.term,
        icon: TERM_ICON,
        context: term.definition,
      })),
    },
  ].filter((group) => group.items.length > 0);
}
