import { createCssVariablesTheme, createHighlighter, type Highlighter } from 'shiki';

export type CodeKind = 'option' | 'name' | 'string' | 'comment';

export interface CodePiece {
  readonly text: string;
  readonly kind?: CodeKind;
}

export const LANGUAGES = [
  'bash',
  'go',
  'http',
  'javascript',
  'json',
  'lua',
  'protobuf',
  'python',
  'sql',
  'typescript',
  'yaml',
] as const;

type Language = (typeof LANGUAGES)[number];

const THEME = createCssVariablesTheme({
  name: 'kinds',
  variablePrefix: '--code-',
  fontStyle: false,
});

const TOKEN = /token-([a-z-]+)\)$/;
const FLAG = /^-{1,2}[a-z]/i;
const WORD = /[a-z]/i;
const QUOTED = /^["'`]/;
const LITERAL = /^(?:[-+]?\.?\d|(?:true|false|null|undefined|nil|None|True|False)$)/;

const isKnown = (language: string): language is Language =>
  (LANGUAGES as readonly string[]).includes(language);

let ready: Promise<Highlighter> | undefined;

const highlighter = (): Promise<Highlighter> =>
  (ready ??= createHighlighter({ themes: [THEME], langs: [...LANGUAGES] }));

function kindOf(
  colour: string | undefined,
  text: string,
  language: Language,
): CodeKind | undefined {
  switch (TOKEN.exec(String(colour))?.[1]) {
    case 'comment':
      return 'comment';
    case 'keyword':
      return WORD.test(text) ? 'name' : undefined;
    case 'function':
      return language === 'bash' ? 'name' : 'option';
    case 'parameter':
      return 'option';
    case 'constant':
      return LITERAL.test(text) ? 'string' : undefined;
    case 'string':
      return language === 'bash' && FLAG.test(text) ? 'option' : 'string';
    case 'string-expression':
      return language === 'http' && !QUOTED.test(text) ? 'name' : 'string';
    default:
      return undefined;
  }
}

export async function highlight(code: string, language: string): Promise<CodePiece[]> {
  if (code === '') return [];
  if (!isKnown(language)) return [{ text: code }];
  const lines = (await highlighter()).codeToTokensBase(code, {
    lang: language,
    theme: THEME,
    tokenizeTimeLimit: 0,
  });
  const pieces: CodePiece[] = [];
  const join = (text: string): void => {
    const last = pieces.pop();
    pieces.push(last === undefined ? { text } : { ...last, text: last.text + text });
  };
  lines.forEach((line, at) => {
    if (at > 0) join('\n');
    for (const token of line) {
      const kind = kindOf(token.color, token.content, language);
      if (token.content.trim() === '' || (pieces.length > 0 && pieces.at(-1)?.kind === kind))
        join(token.content);
      else
        pieces.push(kind === undefined ? { text: token.content } : { text: token.content, kind });
    }
  });
  return pieces;
}

const NAMES: Readonly<Record<Language, string>> = {
  bash: 'Bash',
  go: 'Go',
  http: 'HTTP',
  javascript: 'JavaScript',
  json: 'JSON',
  lua: 'Lua',
  protobuf: 'Protobuf',
  python: 'Python',
  sql: 'SQL',
  typescript: 'TypeScript',
  yaml: 'YAML',
};

export const languageName = (language: string): string | undefined =>
  isKnown(language) ? NAMES[language] : undefined;
