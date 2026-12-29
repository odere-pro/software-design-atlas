export interface SitemapFacts {
  readonly modified: string | null;
  readonly noindex: boolean;
}

export function routeOfPublic(url: string, root: URL): string | null {
  if (!url.startsWith(root.href)) return null;
  const rest = url.slice(root.href.length);
  return rest === '' ? '/index.html' : `/${rest}`;
}

function publicAddress(url: string, root: URL): string {
  if (`${url}/` === root.href) return root.href;
  if (!url.startsWith(root.href) || url.endsWith('/')) return url;
  return url.slice(url.lastIndexOf('/') + 1).includes('.') ? url : `${url}.html`;
}

export function publicSitemap(xml: string, root: URL, facts: ReadonlyMap<string, SitemapFacts>): string {
  const named = xml.replace(/<loc>([^<]*)<\/loc>/g, (_all, url: string) => `<loc>${publicAddress(url, root)}</loc>`);
  return named.replace(/<url>([\s\S]*?)<\/url>/g, (whole: string, inner: string) => {
    const route = routeOfPublic(/<loc>([^<]*)<\/loc>/.exec(inner)?.[1] ?? '', root);
    const fact = route === null ? undefined : facts.get(route);
    if (fact === undefined) return whole;
    if (fact.noindex) return '';
    if (fact.modified === null || inner.includes('<lastmod>')) return whole;
    return `<url>${inner.replace('</loc>', `</loc><lastmod>${fact.modified}</lastmod>`)}</url>`;
  });
}
