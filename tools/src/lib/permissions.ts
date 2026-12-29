export const PROGRAMS: ReadonlySet<string> = new Set([
  'awk', 'bash', 'bun', 'cat', 'chmod', 'chown', 'comm', 'cp', 'curl', 'cut', 'deno', 'diff', 'docker', 'du',
  'echo', 'find', 'gh', 'git', 'grep', 'head', 'jq', 'ln', 'ls', 'make', 'mkdir', 'mv', 'node', 'npm', 'npx',
  'perl', 'pnpm', 'printf', 'python', 'python3', 'rg', 'rm', 'rmdir', 'rsync', 'sed', 'sh', 'sort', 'tail',
  'tar', 'tee', 'touch', 'tr', 'tsc', 'tsx', 'uniq', 'vitest', 'wc', 'wget', 'xargs', 'yarn', 'zsh',
]);

export const SHELL_WORDS: ReadonlySet<string> = new Set([
  '!', '.', ':', '[', '[[', ']]', '{', '}', 'break', 'case', 'cd', 'continue', 'do', 'done', 'elif', 'else',
  'esac', 'exit', 'export', 'false', 'fi', 'for', 'function', 'if', 'in', 'local', 'popd', 'pushd', 'read',
  'return', 'set', 'shift', 'source', 'then', 'trap', 'true', 'unset', 'until', 'wait', 'while',
]);

const SHELL_FENCE = /^(?:bash|sh|shell|zsh|console)$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w-]*)/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
const PLACEHOLDER = /<[^<>\s]*>|…|\.\.\./;
const PROGRAM_WORD = /^[A-Za-z0-9_./][\w.+/-]*$/;
const HEREDOC = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/;

export interface Named {
  line: number;
  cut: boolean;
  template: boolean;
}

export interface Command {
  cmd: string;
  cut: boolean;
  template: boolean;
}

export function pieces(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
      cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] as string))) {
      break;
    } else if (c === ';' || c === '|' || c === '(' || c === ')' || (c === '&' && line[i + 1] === '&')) {
      out.push(cur);
      cur = '';
      if (line[i + 1] === c) i += 1;
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter((p) => p !== '');
}

export function quoteAfter(line: string, open: string | null): string | null {
  let quote = open;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] as string))) {
      break;
    }
  }
  return quote;
}

export function commandOf(piece: string, anyProgram = false): Command | null {
  const words = piece.replace(/^\$ /, '').split(/\s+/).filter((w) => w !== '');
  while (words.length > 0 && ENV.test(words[0] as string)) words.shift();
  const first = words[0] ?? '';
  if (SHELL_WORDS.has(first) || !PROGRAM_WORD.test(first)) return null;
  if (!anyProgram && !PROGRAMS.has(first)) return null;
  const at = words.findIndex((w) => PLACEHOLDER.test(w));
  if (at === 0) return null;
  if (at === -1) return words.length > 1 ? { cmd: words.join(' '), cut: false, template: false } : null;
  const word = words[at] as string;
  const head = word.slice(0, PLACEHOLDER.exec(word)?.index ?? 0);
  const kept = words.slice(0, at);
  if (head !== '') return { cmd: [...kept, head].join(' '), cut: true, template: true };
  return { cmd: kept.join(' '), cut: true, template: false };
}

export function namedCommands(text: string): Map<string, Named> {
  const out = new Map<string, Named>();
  const add = (source: string, line: number, anyProgram: boolean): void => {
    for (const p of pieces(source)) {
      const c = commandOf(p, anyProgram);
      if (c === null) continue;
      const seen = out.get(c.cmd);
      if (seen === undefined) out.set(c.cmd, { line, cut: c.cut, template: c.template });
      else seen.cut ||= c.cut;
    }
  };
  let open: { run: string; label: string } | null = null;
  let heredoc: string | null = null;
  let quote: string | null = null;
  let runOn = false;
  text.split('\n').forEach((line, i) => {
    const m = FENCE.exec(line);
    if (open === null) {
      if (m !== null) {
        open = { run: m[1] as string, label: m[2] as string };
        heredoc = null;
        quote = null;
        runOn = false;
        return;
      }
      for (const span of line.matchAll(/`([^`\n]+)`/g)) add(span[1] as string, i + 1, false);
      return;
    }
    const run = m?.[1];
    if (run !== undefined && run[0] === open.run[0] && run.length >= open.run.length && line.trim() === run) {
      open = null;
      return;
    }
    const shell = SHELL_FENCE.test(open.label);
    if (!shell && open.label !== '') return;
    if (heredoc !== null) {
      if (line.trim() === heredoc) heredoc = null;
      return;
    }
    const continues = quote !== null || runOn;
    const first = line.trim().replace(/^\$ /, '').split(/\s+/)[0] ?? '';
    if (!continues && !shell && !PROGRAMS.has(first)) return;
    quote = quoteAfter(line, quote);
    runOn = quote === null && /\\$/.test(line);
    if (continues || line.trimStart().startsWith('#')) return;
    heredoc = HEREDOC.exec(line)?.[2] ?? null;
    add(line.replace(/\\$/, ''), i + 1, shell);
  });
  return out;
}

export function bashAllows(settings: unknown): string[] {
  const allow = (settings as { permissions?: { allow?: unknown } } | null)?.permissions?.allow;
  if (!Array.isArray(allow)) return [];
  return allow.flatMap((e) => {
    const m = typeof e === 'string' ? /^Bash\((.+)\)$/.exec(e) : null;
    return m === null ? [] : [m[1] as string];
  });
}

export function startsWithWord(cmd: string, prefix: string): boolean {
  return cmd === prefix || cmd.startsWith(`${prefix} `) || cmd.startsWith(`${prefix}/`);
}

export type Cut = Pick<Named, 'cut' | 'template'>;

const WHOLE: Cut = { cut: false, template: false };

export function allows(pattern: string, cmd: string, how: Cut = WHOLE): boolean {
  const wild = pattern.endsWith(':*');
  const base = wild ? pattern.slice(0, -2) : pattern;
  if (wild && startsWithWord(cmd, base)) return true;
  if (how.template) return base.startsWith(cmd);
  return !wild && !how.cut && cmd === pattern;
}

export function coverOf(cmd: string, allowed: readonly string[], kept: readonly string[], how: Cut = WHOLE): string | null {
  const a = allowed.find((p) => allows(p, cmd, how));
  if (a !== undefined) return `Bash(${a})`;
  return kept.find((k) => startsWithWord(cmd, k)) ?? null;
}

export function reachedWrite(pattern: string, writes: readonly string[]): string | null {
  const wild = pattern.endsWith(':*');
  const base = wild ? pattern.slice(0, -2) : pattern;
  return writes.find((w) => startsWithWord(base, w) || (wild && startsWithWord(w, base))) ?? null;
}
