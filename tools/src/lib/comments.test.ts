import { describe, expect, it } from 'vitest';

import { commentsOf, languageOf } from './comments.js';

const found = (file: string, text: string): string[] => (commentsOf(file, text) ?? []).map((c) => c.text);

describe('languageOf', () => {
  it('goes by the name, then by a shell shebang', () => {
    expect(languageOf('a/b.mjs', '')).toBe('script');
    expect(languageOf('a.css', '')).toBe('css');
    expect(languageOf('a.astro', '')).toBe('astro');
    expect(languageOf('a.sh', '')).toBe('shell');
    expect(languageOf('Makefile', '')).toBe('make');
    expect(languageOf('a.yaml', '')).toBe('yaml');
    expect(languageOf('.githooks/pre-commit', '#!/usr/bin/env bash\n')).toBe('shell');
  });

  it('has no reader for another file', () => {
    expect(languageOf('a.md', '')).toBeNull();
    expect(commentsOf('a.py', '# a\n')).toBeNull();
    expect(commentsOf('a.json', '{}')).toBeNull();
  });
});

describe('a comment', () => {
  it('carries its place, its line and its text', () => {
    const text = 'const a = 1;\n\n/* b\n c */ const d = 2; // e\n';
    const all = commentsOf('a.ts', text) ?? [];
    expect(all.map((c) => [c.line, c.text])).toEqual([
      [3, '/* b\n c */'],
      [4, '// e'],
    ]);
    for (const c of all) expect(text.slice(c.start, c.end)).toBe(c.text);
  });
});

describe('script', () => {
  it('finds line, block and doc comments, one time each', () => {
    const text = '/** doc */\nexport function f(/* in */ a: number) {\n  // body\n  return a; // end\n}\n// last';
    expect(found('a.ts', text)).toEqual(['/** doc */', '/* in */', '// body', '// end', '// last']);
  });

  it('passes over a string, a template, a regex and the shebang', () => {
    const text = "#!/usr/bin/env node\nconst a = 'http://x';\nconst b = `// ${a} /* no */`;\nconst c = /\\/\\/ [/*]/;\n";
    expect(found('a.mjs', text)).toEqual([]);
  });

  it('finds a comment in a template expression and one right after the shebang', () => {
    expect(found('a.mjs', '#!/usr/bin/env node\n// top\nconst b = `${1 /* one */}`;\n')).toEqual(['// top', '/* one */']);
  });
});

describe('css', () => {
  it('finds a comment and passes over a string, an escape and a raw url', () => {
    const text = '/* top */\na { content: "/* no */"; background: url(http://x/*y*/z); }\n.b\\/* { color: red; }\n/* open';
    expect(found('a.css', text)).toEqual(['/* top */', '/* open']);
  });

  it('reads a quoted url as a string', () => {
    expect(found('a.css', "a { src: url('a/*b*/c'); } /* c */")).toEqual(['/* c */']);
  });
});

describe('astro', () => {
  it('reads the front matter as script and the rest as markup', () => {
    const text = [
      '---',
      '// front',
      "const a = '<!-- no -->';",
      '---',
      '<!-- markup -->',
      '<p title="// no" class={/* attr */ a}>https://x.y/z</p>',
      '{/* expression */}',
      '<style>',
      '/* style */',
      'a { color: red }',
      '</style>',
      '<script>',
      '// script',
      'run();',
      '</script>',
      '<br><img src="a"/>',
    ].join('\n');
    expect(found('a.astro', text)).toEqual([
      '// front',
      '<!-- markup -->',
      '/* attr */',
      '/* expression */',
      '/* style */',
      '// script',
    ]);
  });

  it('reads a page with no front matter, and an element that never closes', () => {
    expect(found('a.astro', '<p>a</p>\n<!-- b')).toEqual(['<!-- b']);
    expect(found('a.astro', '<style>/* c */ a {}')).toEqual(['/* c */']);
    expect(found('a.astro', '{a // b')).toEqual(['// b']);
  });

  it('follows markup, strings, templates and a regex inside an expression', () => {
    const text = [
      '{list.map((x) => <li data-a={`${x /* in template */} \\` // no`}>// text <b>{x}</b></li>)}',
      "{'} // no' + \"/* no */\"}",
      '{a.replace(/[/}]\\/\\/{/g, "") // after regex',
      '}',
      '{ok && { b: 1 }}',
      '{<><i>// text</i></>}',
      '{a / b / c}',
      '{ok ? <!-- nested --> null : `a`}',
      '<a href=`/x/${y}`>z</a>',
      '<!-- end -->',
    ].join('\n');
    expect(found('a.astro', text)).toEqual(['/* in template */', '// after regex', '<!-- nested -->', '<!-- end -->']);
  });
});

describe('shell', () => {
  it('finds a comment on its own line and after a command', () => {
    expect(found('a.sh', '#!/bin/sh\n# one\necho a # two\nx=1;# three\n# four')).toEqual(['# one', '# two', '# three', '# four']);
  });

  it('passes over quotes, escapes, expansions and a # in a word', () => {
    const text = [
      "echo '# a' \"# b $(echo c) `echo d` ${x# e} $((1 + 2))\" \\# f g#h",
      'n=${#list} m=${x##*/} o=$(( 16#ff + (1) )) p=$#',
      "q=$'it\\'s # r'",
      '(( n > 1 )) && echo s',
      'echo t \\',
      ' u',
    ].join('\n');
    expect(found('a.sh', text)).toEqual([]);
  });

  it('finds a comment inside a substitution', () => {
    expect(found('a.sh', 'a="$(\n  # in\n  echo b\n)" # out\n`# tick\necho`\n')).toEqual(['# in', '# out', '# tick']);
  });

  it('passes over a here-document and finds the comment after it', () => {
    const text = [
      'cat <<EOF # beside',
      '# a',
      'EOF',
      "cat <<-'END' <<\"TWO\"",
      '# b',
      '\tEND',
      '# c',
      'TWO',
      'cat <<\\RAW',
      '# d',
      'RAW',
      'cat <<<"# e" < file',
      '# after',
      'cat <<NEVER',
      '# f',
    ].join('\n');
    expect(found('a.sh', text)).toEqual(['# beside', '# after']);
  });

  it('knows the ) of a case pattern from the end of a substitution', () => {
    const text = 'x=$(case "$1" in\n  a) echo b ;; # one\n  (c) echo d ;;\nesac) # two\necho "in case" case # three\n';
    expect(found('a.sh', text)).toEqual(['# one', '# two', '# three']);
  });
});

describe('make', () => {
  it('finds a comment beside a rule, a variable and a recipe line', () => {
    const text = '# top\nA := 1 # var\na: b # rule\n\t@echo "# no" # recipe\n\t# own line\n';
    expect(found('Makefile', text)).toEqual(['# top', '# var', '# rule', '# recipe', '# own line']);
  });

  it('passes over an escaped # and one in a function call', () => {
    expect(found('Makefile', 'A := \\#x $(subst #,y,z) ${B#c}\n')).toEqual([]);
  });

  it('follows a continued line, in a comment and in a recipe', () => {
    expect(found('Makefile', '# a \\\n still a\nb:\n\techo "c \\\n\t# no" \\\n\t; echo d\n')).toEqual(['# a \\\n still a']);
  });

  it('reads a define as shell, closed or not', () => {
    expect(found('Makefile', 'define X\necho "# no" # yes\nendef\n# z\ndefine Y\n# w\n')).toEqual(['# yes', '# z', '# w']);
  });
});

describe('yaml', () => {
  it('finds a comment and passes over a # in a value', () => {
    const text = "# top\na: b#c # one\nd: \"# no\" # two\ne: '# it''s' # three\nf: [\"# no\", '#'] # four\n";
    expect(found('a.yml', text)).toEqual(['# top', '# one', '# two', '# three', '# four']);
  });

  it('reads a run block as shell and leaves another block scalar alone', () => {
    const text = [
      'steps:',
      '  - run: | # beside',
      '      echo "# no" # yes',
      '',
      '      echo b',
      '  - name: x',
      '    with: >-',
      '      # text',
      '    run: |',
      '  - name: y # z',
    ].join('\n');
    expect(found('a.yml', text)).toEqual(['# beside', '# yes', '# z']);
  });
});
