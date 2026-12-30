const HOLDER = 'FIGURE';

export function bindFolds(view: Window): void {
  const open = (): void => {
    const id = view.location.hash.slice(1);
    const target = id === '' ? null : view.document.getElementById(id);
    if (target === null) return;
    const closed: Element[] =
      target.tagName === HOLDER ? [...target.querySelectorAll('details:not([open])')] : [];
    for (let at: Element | null = target; at !== null; at = at.parentElement)
      if (at.tagName === 'DETAILS' && !at.hasAttribute('open')) closed.push(at);
    for (const fold of closed) fold.setAttribute('open', '');
    if (closed.length > 0) target.scrollIntoView();
  };
  view.addEventListener('hashchange', open);
  open();
}
