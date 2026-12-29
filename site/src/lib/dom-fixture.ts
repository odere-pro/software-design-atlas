import { Window } from 'happy-dom';

export interface Fixture {
  window: Window;
  document: Document;
}

export function fixture(body: string): Fixture {
  const window = new Window({ url: 'https://kb.test/' });
  window.document.body.innerHTML = body;
  return { window, document: window.document as unknown as Document };
}
