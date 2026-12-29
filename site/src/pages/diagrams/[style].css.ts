import type { APIRoute, GetStaticPaths } from 'astro';

import { diagrams, drawPages } from '../../components/PageBody/drawn';
import { corpus } from '../../lib/library';

export const getStaticPaths = (async () => {
  await drawPages(corpus.pages.map((page) => page.slug));
  return [...diagrams.styles()].map(([style, css]) => ({ params: { style }, props: { css } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ css: string }> = ({ props }) =>
  new Response(props.css, { headers: { 'content-type': 'text/css' } });
