import ts from 'typescript';

export interface Comment {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly text: string;
}

interface Span {
  readonly start: number;
  readonly end: number;
}

export type Language = 'script' | 'css' | 'astro' | 'shell' | 'make' | 'yaml';

const LANGUAGES: readonly [RegExp, Language][] = [
  [/\.[cm]?[jt]s$/, 'script'],
  [/\.css$/, 'css'],
  [/\.astro$/, 'astro'],
  [/\.sh$/, 'shell'],
  [/(?:^|\/)Makefile$/, 'make'],
  [/\.ya?ml$/, 'yaml'],
];

const SHEBANG = /^#![^\n]*/;
const SHELL_SHEBANG = /^#![^\n]*\b(?:ba|z|da)?sh\b/;

export function languageOf(file: string, text: string): Language | null {
  const byName = LANGUAGES.find(([name]) => name.test(file));
  if (byName) return byName[1];
  return SHELL_SHEBANG.test(text) ? 'shell' : null;
}

const shebangLength = (text: string): number => SHEBANG.exec(text)?.[0].length ?? 0;

function scriptSpans(text: string): Span[] {
  const source = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = new Map<number, Span>();
  const keep = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const r of ranges ?? []) found.set(r.pos, { start: r.pos, end: r.end });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(source);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    keep(ts.getLeadingCommentRanges(text, node.pos === 0 ? shebangLength(text) : node.pos));
    keep(ts.getTrailingCommentRanges(text, node.end));
  };
  visit(source);
  return [...found.values()];
}

function skipQuoted(text: string, at: number): number {
  const quote = text[at];
  let i = at + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1;
  return Math.min(i + 1, text.length);
}

function closeOf(text: string, close: string, from: number): number {
  const at = text.indexOf(close, from);
  return at === -1 ? text.length : at + close.length;
}

function cssSpans(text: string): Span[] {
  const spans: Span[] = [];
  const rawUrl = /url\(\s*(?!["'\s])[^)]*\)/iy;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    rawUrl.lastIndex = i;
    if (c === '\\') i += 2;
    else if (c === '"' || c === "'") i = skipQuoted(text, i);
    else if (text.startsWith('/*', i)) {
      const end = closeOf(text, '*/', i + 2);
      spans.push({ start: i, end });
      i = end;
    } else i = rawUrl.test(text) ? rawUrl.lastIndex : i + 1;
  }
  return spans;
}

const shifted = (spans: readonly Span[], by: number): Span[] =>
  spans.map((s) => ({ start: s.start + by, end: s.end + by }));

const REGEX_MAY_FOLLOW = /(?:^|[=(,:;!&|?{}[+\-*%~^<>]|\b(?:return|typeof|case|in|of|void|delete))\s*$/;
const RAW_ELEMENT = /^<(style|script)\b/i;

class AstroMarkup {
  readonly spans: Span[] = [];

  constructor(private readonly text: string) {}

  markup(from: number, nested: boolean): number {
    const { text } = this;
    let i = from;
    let depth = 0;
    while (i < text.length) {
      if (text.startsWith('<!--', i)) i = this.htmlComment(i);
      else if (text[i] === '{') i = this.expression(i + 1);
      else if (text[i] === '<' && /^<\/?[A-Za-z>]/.test(text.slice(i, i + 3))) {
        const tag = this.tag(i);
        i = tag.end;
        depth += tag.depth;
        if (nested && depth <= 0) return i;
      } else i += 1;
    }
    return i;
  }

  private htmlComment(at: number): number {
    const end = closeOf(this.text, '-->', at + 4);
    this.spans.push({ start: at, end });
    return end;
  }

  private tag(at: number): { end: number; depth: number } {
    const { text } = this;
    const closing = text[at + 1] === '/';
    let i = at + 1;
    while (i < text.length && text[i] !== '>') {
      const c = text[i];
      if (c === '"' || c === "'") i = closeOf(text, c, i + 1);
      else if (c === '`') i = this.template(i + 1);
      else if (c === '{') i = this.expression(i + 1);
      else i += 1;
    }
    const open = text.slice(at, i);
    const end = Math.min(i + 1, text.length);
    if (closing) return { end, depth: -1 };
    if (open.endsWith('/') || /^<(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b/i.test(open)) {
      return { end, depth: 0 };
    }
    const raw = RAW_ELEMENT.exec(open)?.[1]?.toLowerCase();
    return raw === undefined ? { end, depth: 1 } : { end: this.rawElement(raw, end), depth: 0 };
  }

  private rawElement(name: string, from: number): number {
    const { text } = this;
    const rest = new RegExp(`</${name}\\s*>`, 'i').exec(text.slice(from));
    const until = rest === null ? text.length : from + rest.index;
    const body = text.slice(from, until);
    this.spans.push(...shifted(name === 'style' ? cssSpans(body) : scriptSpans(body), from));
    return until + (rest?.[0].length ?? 0);
  }

  private template(from: number): number {
    const { text } = this;
    let i = from;
    while (i < text.length && text[i] !== '`') {
      if (text[i] === '\\') i += 2;
      else if (text.startsWith('${', i)) i = this.expression(i + 2);
      else i += 1;
    }
    return Math.min(i + 1, text.length);
  }

  private expression(from: number): number {
    const { text } = this;
    let i = from;
    let depth = 1;
    while (i < text.length) {
      const c = text[i] as string;
      if (c === '"' || c === "'") i = skipQuoted(text, i);
      else if (c === '`') i = this.template(i + 1);
      else if (text.startsWith('<!--', i)) i = this.htmlComment(i);
      else if (text.startsWith('/*', i) || text.startsWith('//', i)) i = this.scriptComment(i);
      else if (c === '/' && this.operandAt(from, i)) i = this.regex(i);
      else if (c === '<' && /^<[A-Za-z>]/.test(text.slice(i, i + 2)) && this.operandAt(from, i)) i = this.markup(i, true);
      else {
        depth += c === '{' ? 1 : c === '}' ? -1 : 0;
        i += 1;
        if (depth === 0) return i;
      }
    }
    return i;
  }

  private operandAt(from: number, at: number): boolean {
    return REGEX_MAY_FOLLOW.test(this.text.slice(Math.max(from, at - 40), at));
  }

  private scriptComment(at: number): number {
    const { text } = this;
    const newline = text.indexOf('\n', at);
    const lineEnd = newline === -1 ? text.length : newline;
    const end = text[at + 1] === '*' ? closeOf(text, '*/', at + 2) : lineEnd;
    this.spans.push({ start: at, end });
    return end;
  }

  private regex(at: number): number {
    const { text } = this;
    let i = at + 1;
    let inClass = false;
    while (i < text.length && text[i] !== '\n' && (inClass || text[i] !== '/')) {
      if (text[i] === '\\') i += 1;
      else if (text[i] === '[') inClass = true;
      else if (text[i] === ']') inClass = false;
      i += 1;
    }
    return i + 1;
  }
}

function astroSpans(text: string): Span[] {
  const front = /^(\s*---[^\S\n]*\n)([\s\S]*?)(^---[^\S\n]*$)/m.exec(text);
  const opens = front !== null && front.index === 0;
  const lead = opens ? (front[1] as string).length : 0;
  const code = opens ? (front[2] as string) : '';
  const page = new AstroMarkup(text);
  page.markup(opens ? front[0].length : 0, false);
  return [...shifted(scriptSpans(code), lead), ...page.spans];
}

interface Heredoc {
  readonly word: string;
  readonly tabs: boolean;
}

const HEREDOC = /<<(-?)[^\S\n]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][\w-]*))/y;
const WORD_BREAK = /[\s;&|()]/;
const COMMAND_POSITION = /(?:^|[\n;&|(){]|\b(?:then|do|else))\s*$/;

type ShellFrame = 'command' | 'case' | 'parameter' | 'arithmetic' | 'quoted' | 'backtick';

class ShellText {
  readonly spans: Span[] = [];
  private readonly pending: Heredoc[] = [];
  private readonly frames: ShellFrame[] = ['command'];

  constructor(private readonly text: string) {}

  scan(): Span[] {
    let i = shebangLength(this.text);
    while (i < this.text.length) i = this.step(i);
    return this.spans;
  }

  private get frame(): ShellFrame {
    return this.frames.at(-1) as ShellFrame;
  }

  private step(i: number): number {
    const { text, frame } = this;
    const c = text[i] as string;
    if (c === '\\') return i + 2;
    if (c === '\n' && this.pending.length > 0) return this.heredocs(i + 1);
    if (c === '"') return this.toggle('quoted', i);
    if (c === '`') return this.toggle('backtick', i);
    if (c === '$') return this.dollar(i);
    if (frame === 'quoted') return i + 1;
    if (c === "'") return closeOf(text, "'", i + 1);
    if (frame === 'parameter') return this.closeOn('}', c, i);
    if (frame === 'arithmetic') return this.arithmetic(c, i);
    if (c === '#' && this.startsWord(i)) return this.comment(i);
    if (c === '<') return this.redirect(i);
    if (c === '(') return this.open(text[i + 1] === '(' ? 'arithmetic' : 'command', i, text[i + 1] === '(' ? 2 : 1);
    if (this.startsWord(i)) return this.word(i);
    return this.closeOn(')', c, i);
  }

  private startsWord(i: number): boolean {
    return i === 0 || (WORD_BREAK.test(this.text[i - 1] as string) && this.text[i - 2] !== '\\') || this.text[i - 1] === '`';
  }

  private word(i: number): number {
    const name = /^[A-Za-z_]\w*/.exec(this.text.slice(i, i + 64))?.[0];
    if (name === undefined) return this.closeOn(')', this.text[i] as string, i);
    if (COMMAND_POSITION.test(this.text.slice(Math.max(0, i - 40), i))) {
      if (name === 'case') this.frames.push('case');
      if (name === 'esac' && this.frame === 'case') this.frames.pop();
    }
    return i + name.length;
  }

  private open(frame: ShellFrame, i: number, width: number): number {
    this.frames.push(frame);
    return i + width;
  }

  private toggle(frame: 'quoted' | 'backtick', i: number): number {
    if (this.frame === frame) this.frames.pop();
    else this.frames.push(frame);
    return i + 1;
  }

  private closeOn(close: string, c: string, i: number): number {
    const closes = c === close && this.frames.length > 1 && (this.frame === 'command' || this.frame === 'parameter');
    if (closes) this.frames.pop();
    return i + 1;
  }

  private arithmetic(c: string, i: number): number {
    if (c === '(') return this.open('arithmetic', i, 1);
    if (c !== ')') return i + 1;
    this.frames.pop();
    return this.text[i + 1] === ')' && this.frame !== 'arithmetic' ? i + 2 : i + 1;
  }

  private dollar(i: number): number {
    const { text } = this;
    if (text.startsWith('$((', i)) return this.open('arithmetic', i, 3);
    if (text[i + 1] === '(') return this.open('command', i, 2);
    if (text[i + 1] === '{') return this.open('parameter', i, 2);
    if (text[i + 1] === "'" && this.frame !== 'quoted') return skipQuoted(text, i + 1);
    return i + 1;
  }

  private comment(at: number): number {
    const newline = this.text.indexOf('\n', at);
    const end = newline === -1 ? this.text.length : newline;
    this.spans.push({ start: at, end });
    return end;
  }

  private redirect(i: number): number {
    if (this.text.startsWith('<<<', i)) return i + 3;
    HEREDOC.lastIndex = i;
    const m = HEREDOC.exec(this.text);
    if (m === null) return i + 1;
    this.pending.push({ word: (m[2] ?? m[3] ?? m[4]) as string, tabs: m[1] === '-' });
    return HEREDOC.lastIndex;
  }

  private heredocs(from: number): number {
    let i = from;
    for (const doc of this.pending.splice(0)) {
      while (i < this.text.length) {
        const end = closeOf(this.text, '\n', i);
        const line = this.text.slice(i, end).replace(/\n$/, '');
        i = end;
        if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.word) break;
      }
    }
    return i;
  }
}

const shellSpans = (text: string): Span[] => new ShellText(text).scan();

interface Line {
  readonly start: number;
  readonly text: string;
}

function linesOf(text: string): Line[] {
  let start = 0;
  return text.split('\n').map((line) => {
    const at = { start, text: line };
    start += line.length + 1;
    return at;
  });
}

const textOf = (lines: readonly Line[], from: number, to: number): string =>
  lines.slice(from, to).map((l) => l.text).join('\n');

function makeComment(line: string): number {
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '\\') i += 1;
    else if (c === '$' && /[({]/.test(line[i + 1] ?? '')) depth += 1;
    else if (/[)}]/.test(c as string) && depth > 0) depth -= 1;
    else if (c === '#' && depth === 0) return i;
  }
  return -1;
}

function makeSpans(text: string): Span[] {
  const spans: Span[] = [];
  const lines = linesOf(text);
  let i = 0;
  while (i < lines.length) {
    const { start, text: line } = lines[i] as Line;
    const from = i;
    i += 1;
    if (/^\s*define\b/.test(line)) {
      while (i < lines.length && !/^\s*endef\b/.test((lines[i] as Line).text)) i += 1;
      spans.push(...shifted(shellSpans(textOf(lines, from + 1, i)), start + line.length + 1));
      continue;
    }
    while (i < lines.length && (lines[i - 1] as Line).text.endsWith('\\')) i += 1;
    const body = textOf(lines, from, i);
    if (line.startsWith('\t')) {
      spans.push(...shifted(shellSpans(body.replace(/^\t[@+-]*/, (m) => ' '.repeat(m.length))), start));
      continue;
    }
    const at = makeComment(body);
    if (at !== -1) spans.push({ start: start + at, end: start + body.length });
  }
  return spans;
}

function yamlComment(line: string): number {
  let i = 0;
  let valueStarts = true;
  while (i < line.length) {
    const c = line[i] as string;
    if (valueStarts && (c === '"' || c === "'")) {
      i = c === '"' ? skipQuoted(line, i) : closeOf(line, "'", i + 1);
      valueStarts = false;
      continue;
    }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1] as string))) return i;
    if (/[[{,]/.test(c) || (/[:-]/.test(c) && /^\s/.test(line.slice(i + 1)))) valueStarts = true;
    else if (!/\s/.test(c)) valueStarts = false;
    i += 1;
  }
  return -1;
}

const BLOCK_SCALAR = /^(\s*)(?:- )*(?:([\w.-]+)\s*:\s*)?[|>][+-]?\d?[+-]?\s*(?:\s#.*)?$/;

const isDeeper = (line: string, indent: number): boolean => line.trim() === '' || line.search(/\S/) > indent;

function yamlSpans(text: string): Span[] {
  const spans: Span[] = [];
  const lines = linesOf(text);
  let i = 0;
  while (i < lines.length) {
    const { start, text: line } = lines[i] as Line;
    const at = yamlComment(line);
    if (at !== -1) spans.push({ start: start + at, end: start + line.length });
    const scalar = BLOCK_SCALAR.exec(line);
    i += 1;
    if (scalar === null) continue;
    const indent = (scalar[1] as string).length;
    const first = i;
    while (i < lines.length && isDeeper((lines[i] as Line).text, indent)) i += 1;
    if (scalar[2] === 'run' && first < i) {
      spans.push(...shifted(shellSpans(textOf(lines, first, i)), (lines[first] as Line).start));
    }
  }
  return spans;
}

const READERS: Readonly<Record<Language, (text: string) => Span[]>> = {
  script: scriptSpans,
  css: cssSpans,
  astro: astroSpans,
  shell: shellSpans,
  make: makeSpans,
  yaml: yamlSpans,
};

export function commentsOf(file: string, text: string): Comment[] | null {
  const language = languageOf(file, text);
  if (language === null) return null;
  let line = 1;
  let seen = 0;
  return READERS[language](text)
    .sort((a, b) => a.start - b.start)
    .map(({ start, end }) => {
      for (; seen < start; seen += 1) if (text[seen] === '\n') line += 1;
      return { start, end, line, text: text.slice(start, end) };
    });
}
