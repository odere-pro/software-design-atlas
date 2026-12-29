import { publicRoot } from '../../tools/src/site/site-output';

export const root = publicRoot();

export const base = root.pathname;

export const HOME = '/index.html';

export const to = (route: string): string =>
  route === HOME ? base : `${base}${route.replace(/^\//, '')}`;

export const absolute = (route: string): string => new URL(to(route), root).href;

export const slugOf = (route: string): string => route.replace(/^\/|\.html$/g, '');
