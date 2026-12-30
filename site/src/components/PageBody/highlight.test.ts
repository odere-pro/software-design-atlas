import { describe, expect, it } from 'vitest';

import { highlight, languageName, LANGUAGES, type CodePiece } from './highlight';

const kindOf = (pieces: readonly CodePiece[], word: string): string | undefined =>
  pieces.find((piece) => piece.text.includes(word))?.kind;

const textOf = (pieces: readonly CodePiece[]): string => pieces.map(({ text }) => text).join('');

const SKETCH = [
  'class Breaker {',
  '  private failures = 0; // true while the one trial call runs',
  '',
  '  state(): "closed" | "open" {',
  '    return this.failures < 5 ? "closed" : "open";',
  '  }',
  '}',
].join('\n');

describe('highlight', () => {
  it('keeps each character of the code, in order', async () => {
    expect(textOf(await highlight(SKETCH, 'typescript'))).toBe(SKETCH);
  });

  it('gives a keyword, a string, a number and a comment their kind', async () => {
    const pieces = await highlight(SKETCH, 'typescript');
    expect(kindOf(pieces, 'class')).toBe('name');
    expect(kindOf(pieces, '"closed"')).toBe('string');
    expect(kindOf(pieces, '0')).toBe('string');
    expect(kindOf(pieces, '// true while')).toBe('comment');
  });

  it('leaves the name of a constant, a plain word and a sign with no kind', async () => {
    expect(await highlight('const total = count;', 'typescript')).toEqual([
      { text: 'const ', kind: 'name' },
      { text: 'total = count;' },
    ]);
  });

  it('marks the name of a function and of a type as an option, and an object as plain', async () => {
    const pieces = await highlight(
      'if (this.state === State.Open) throw new OpenError();',
      'typescript',
    );
    expect(pieces).toEqual([
      { text: 'if', kind: 'name' },
      { text: ' (this.state === State.Open) ' },
      { text: 'throw new ', kind: 'name' },
      { text: 'OpenError', kind: 'option' },
      { text: '();' },
    ]);
  });

  it('marks a number and a fixed value as a string', async () => {
    const pieces = await highlight('return ok ? null : 3;', 'typescript');
    expect(kindOf(pieces, 'null')).toBe('string');
    expect(kindOf(pieces, '3')).toBe('string');
    expect(kindOf(pieces, ':')).toBeUndefined();
  });

  it('marks a comment at the end of a line that has code', async () => {
    expect(await highlight('go(); // why', 'typescript')).toEqual([
      { text: 'go', kind: 'option' },
      { text: '(); ' },
      { text: '// why', kind: 'comment' },
    ]);
  });

  it('marks the command of a shell line as a name', async () => {
    const pieces = await highlight('curl -sS "https://x" | jq .items # list', 'bash');
    expect(kindOf(pieces, 'curl')).toBe('name');
    expect(kindOf(pieces, 'jq')).toBe('name');
    expect(kindOf(pieces, '-sS')).toBe('option');
    expect(kindOf(pieces, '| ')).toBeUndefined();
    expect(kindOf(pieces, '# list')).toBe('comment');
  });

  it('marks the name of a header as a name, and its value and a quoted text as a string', async () => {
    const pieces = await highlight(
      'POST /v1/orders HTTP/1.1\nHost: api.example.com\n\n{"sku": "a-1"}',
      'http',
    );
    expect(kindOf(pieces, 'POST')).toBe('name');
    expect(kindOf(pieces, 'Host')).toBe('name');
    expect(kindOf(pieces, 'api.example.com')).toBe('string');
    expect(kindOf(pieces, '"sku"')).toBe('name');
    expect(kindOf(pieces, '"a-1"')).toBe('string');
  });

  it('marks the flag of a command as an option, and its text as a string', async () => {
    const pieces = await highlight('node scripts/kb.mjs find "slow call" --limit 5', 'bash');
    expect(kindOf(pieces, '--limit')).toBe('option');
    expect(kindOf(pieces, '"slow call"')).toBe('string');
    expect(kindOf(pieces, 'scripts/kb.mjs')).toBe('string');
  });

  it('marks the parameter of a function as an option', async () => {
    const pieces = await highlight('def area(width):\n    return width', 'python');
    expect(kindOf(pieces, 'width')).toBe('option');
  });

  it('joins the pieces of one kind that stand together', async () => {
    const pieces = await highlight('// one\n// two', 'typescript');
    expect(pieces).toEqual([{ text: '// one\n// two', kind: 'comment' }]);
  });

  it('keeps an empty first line of the code as a piece with no kind', async () => {
    const pieces = await highlight('\nconst a = 1;', 'typescript');
    expect(pieces[0]).toEqual({ text: '\n' });
    expect(pieces.map((piece) => piece.text).join('')).toBe('\nconst a = 1;');
  });

  it('gives a language that it does not know back as one piece', async () => {
    expect(await highlight('graph TD; a-->b', 'mermaid')).toEqual([{ text: 'graph TD; a-->b' }]);
    expect(await highlight('plain', '')).toEqual([{ text: 'plain' }]);
  });

  it('gives code with no character back as no piece', async () => {
    expect(await highlight('', 'typescript')).toEqual([]);
  });

  it('knows each language of a code block of the knowledge base', async () => {
    for (const language of LANGUAGES)
      expect(textOf(await highlight('a = "b"\n', language))).toBe('a = "b"\n');
  });
});

describe('languageName', () => {
  it('gives the name of a language that the site colours, and none for another', () => {
    expect(languageName('typescript')).toBe('TypeScript');
    expect(languageName('http')).toBe('HTTP');
    expect(languageName('text')).toBeUndefined();
    expect(languageName('')).toBeUndefined();
  });
});
