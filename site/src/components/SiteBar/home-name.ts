const NAME = /<p data-part="app-name">([^<]+)<\/p>/;

function nameParts(name: string): string {
  const cut = name.lastIndexOf(' ') + 1;
  return cut === 0
    ? name
    : `<span class="home-lead">${name.slice(0, cut)}</span>${name.slice(cut)}`;
}

export function linkHomeName(bar: string, href: string, current: boolean): string {
  if (!NAME.test(bar)) throw new Error('SiteBar: the AppNav of the kit has no app name to link');
  const here = current ? ' aria-current="page"' : '';
  return bar.replace(
    NAME,
    (_, name: string) =>
      `<p class="home-name" data-part="app-name"><a class="home-link" href="${href}"${here}>${nameParts(name)}</a></p>`,
  );
}
