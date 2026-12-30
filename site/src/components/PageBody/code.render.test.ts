import { describe, expect, it } from 'vitest';

import { renderComponent } from '../../lib/render-fixture';
import Code from './Code.astro';

const render = (props: Record<string, unknown>): Promise<string> =>
  renderComponent(Code, { props: { description: 'How it works', ...props } });
const long = Array.from({ length: 31 }, (_, i) => `const a${String(i)} = "x";`).join('\n');

describe('Code', () => {
  it('shows the name of the language and gives each kind of word its mark', async () => {
    const html = await render({ code: 'const a = "x"; // why', language: 'typescript' });
    expect(html).toMatch(/<span data-part="language">TypeScript<\/span>/);
    expect(html).toContain('<code class="language-typescript">');
    expect(html).toContain(
      '<span data-code="name">const </span>a = <span data-code="string">&quot;x&quot;</span>; <span data-code="comment">// why</span>',
    );
    expect(html).not.toContain('<details');
  });

  it('keeps each character of the code, and a button that copies it', async () => {
    const html = await render({ code: 'if (a < b && c) {\n  go();\n}', language: 'typescript' });
    const text = (/<code[^>]*>([\s\S]*?)<\/code>/.exec(html)?.[1] ?? '')
      .replace(/<[^>]+>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&amp;', '&');
    expect(text).toBe('if (a < b && c) {\n  go();\n}');
    expect(html).toContain('<button');
    expect(html).toContain('How it works');
  });

  it('shows code in a language with no name as plain text, with no label', async () => {
    const html = await render({ code: 'a -> b', language: 'text', id: 'code-1' });
    expect(html).toContain('<pre><code>a -&gt; b</code></pre>');
    expect(html).not.toContain('data-part="language"');
    expect(html).toMatch(/<div[^>]*id="code-1"/);
  });

  it('folds a block of 31 lines behind a line that says what it holds', async () => {
    const html = await render({ code: long, language: 'typescript', id: 'code-2' });
    expect(html).toMatch(/<details[^>]*class="ui-disclosure code-fold"/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('Show the code: 31 lines of TypeScript');
    expect(html).toMatch(/<details[\s\S]*<div[^>]*id="code-2"[\s\S]*<pre>/);
    expect(html).toContain('a30');
  });
});
