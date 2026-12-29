import { base } from '../../site';

const ANCHOR = /<a href="([^"]*)"/g;

export const cellMarkup = (html: string): string =>
  html.replace(ANCHOR, (_, href: string) =>
    href.startsWith('/')
      ? `<a class="ui-link" href="${base}${href.slice(1)}"`
      : `<a class="ui-link" href="${href}"`,
  );
