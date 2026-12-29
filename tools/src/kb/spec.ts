import { argValueOf, CLI_SUPERSET, cliLineOf, OPS, opOf, ruleOf, type CliOnlyFlag, type OpName, type SupersetName } from './ops.js';

export type CliFlag = CliOnlyFlag;

export interface CliCommand {
  readonly name: string;
  readonly args: string;
  readonly group: 'read' | 'write' | 'index';
  readonly desc: string;
  readonly flags: readonly CliFlag[];
  readonly note?: string;
}

const flagDesc = (d: string): string => `${d.charAt(0).toLowerCase()}${d.slice(1)}`.replace(/\.$/, '');

export function commandOfOp(name: OpName): CliCommand {
  const op = opOf(name);
  if (op === undefined) throw new Error(`no operation ${name}`);
  const flags: CliFlag[] = [];
  for (const [key, arg] of Object.entries(op.args)) {
    if (key === op.positional?.arg || key === 'json' || arg.servers === true) continue;
    flags.push({ flag: arg.type === 'boolean' ? `--${key}` : `--${key} ${argValueOf(arg)}`, desc: flagDesc(arg.description) });
  }
  return {
    name,
    args: op.positional?.usage ?? '',
    group: op.writes ? 'index' : 'read',
    desc: op.cli.desc,
    flags: [...flags, ...op.cli.flags],
    ...(op.cli.note === undefined ? {} : { note: op.cli.note }),
  };
}

const REINDEX_FLAG: CliFlag = { flag: '--reindex', desc: 'then reindex the page(s) written into ATLAS_RAG_STORE, as kb.mjs reindex does' };

const WRITERS: readonly CliCommand[] = [
  {
    name: 'set', args: '<id>', group: 'write',
    desc: 'Set the page\'s frontmatter. Each list flag takes JSON, so a value survives a comma inside a sentence.',
    flags: [
      { flag: '--aliases \'["CB"]\'' }, { flag: '--tags \'[…]\'' }, { flag: '--solves \'[…]\'' }, { flag: '--asks \'[…]\'' },
      { flag: '--essence "…"' },
      { flag: '--favourite true|false', desc: 'the editorial pick — a * chip and a hub filter' },
    ],
  },
  {
    name: 'wild', args: '<id>', group: 'write',
    desc: 'Replace the wild block: who ships a pattern ("In the wild"), a hazard\'s incidents, papers and fixes ("In production"), a principle\'s sources, enforcement and pushback ("Sources and cases"). Real, checkable items only.',
    flags: [{ flag: '--items \'[{"id":"envoy","name":"Envoy","note":"…"}]\'' }],
    note: 'Replaces the WHOLE block, so re-supply every item. Dump the current one with `get --block wild --json`, which returns exactly this shape. Text may carry `<code>` and all other markup is escaped.',
  },
  {
    name: 'production', args: '<id>', group: 'write',
    desc: 'Replace the production block ("Operating it"): what it takes to run the pattern.',
    flags: [
      { flag: '--knobs \'[{"label":…,"note":…}]\'' }, { flag: '--signals \'[…]\'' },
      { flag: '--failures \'[…]\'' }, { flag: '--checklist \'["…"]\'' },
    ],
    note: 'Replaces the whole block, same as `wild`. Any list may be empty and its group is simply omitted.',
  },
  {
    name: 'explain', args: '<id>', group: 'write',
    desc: 'Write the explain block: one paragraph of expert-grade explanation in plain words, a costs list, then one short example.',
    flags: [
      { flag: '--text "…"', desc: 'the paragraph, 60 to 180 words, no bold label; write [term](path.md) to link a term on its first use' },
      { flag: '--costs \'[{"lead":"…","note":"…"}]\'', desc: '2 to 4 bullets of at most 25 words each, a bold lead and a note; a note may link a term as [term](path.md); required on a pattern; left out it keeps the page\'s own list, [] drops it' },
      { flag: '--example "…"', desc: 'the example paragraph, at most 120 words; the **Example.** label is added' },
      { flag: '--example-lang <lang>', desc: 'write the example as a fenced sketch in that language instead (at most 25 lines, newlines kept)' },
      { flag: '--example-caption "…"', desc: 'the question the sketch answers; required with --example-lang' },
    ],
    note: 'Replaces the whole block and refuses a shape KB-014 rejects. Both text and example empty removes the block. kb.mjs get <id> --block explain --json dumps the current text, costs and example.',
  },
  {
    name: 'examples', args: '<id>', group: 'write',
    desc: 'Write the examples block: good uses of the idea, then bad ones, each a bold lead and a note. Not on a theme.',
    flags: [
      { flag: '--good \'[{"lead":"…","note":"…","sketch":{"lang":"…","code":"…"}}]\'', desc: '2 to 4 items of at most 80 words each, the lead counted; a note may link a page as [term](path.md); `sketch` is optional, a bare fence of at most 15 lines in a sketch language, never mermaid' },
      { flag: '--bad \'[{"lead":"…","note":"…"}]\'', desc: 'the misuses, in the same shape and bounds' },
    ],
    note: 'Replaces the whole block and refuses a shape KB-017 rejects; both lists [] removes it. kb.mjs get <id> --block examples --json dumps the current items in this shape. Draw every item from the page\'s own blocks: no invented product, number or incident.',
  },
  {
    name: 'usecases', args: '<id>', group: 'write',
    desc: 'Write the use-cases block: the situations the idea fits, each a bold lead and a note. Not on a theme.',
    flags: [
      { flag: '--items \'[{"lead":"…","note":"…"}]\'', desc: '3 to 6 items of at most 60 words each, the lead counted; a note may link a page as [term](path.md)' },
    ],
    note: 'Replaces the whole block and refuses a shape KB-018 rejects; [] removes it. kb.mjs get <id> --block usecases --json dumps the current items.',
  },
  {
    name: 'link', args: '<from> <verb> <to>', group: 'write',
    desc: 'Declare a relationship. Writes the one edge record both pages render from, which is what keeps the graph bidirectional.',
    flags: [
      { flag: '--note "…"' },
      { flag: '--note-back "…"' },
      { flag: '--group "…"', desc: 'the heading this side sits under on its page, when it is not the verb\'s own' },
      { flag: '--group-back "…"', desc: 'the same for the other side' },
      { flag: '--maps <row-id>', desc: 'on an implements edge, the capability mapping row or comparison matrix row it pins (mapping-row-N, matrix-row-N); the row\'s label is written beside it, and the relations gate fails the pin once that row moves' },
    ],
    note: 'Each side may phrase its note its own way; only the edge and its verb must agree. Regrouping an edge is `unlink` then `link --group`.',
  },
  {
    name: 'unlink', args: '<a> <b>', group: 'write',
    desc: 'Drop the edge between two pages, whatever verb each side reads. Re-typing an edge is `unlink` then `link`.',
    flags: [],
  },
  {
    name: 'new', args: '<id>', group: 'write',
    desc: 'Scaffold a page with every block its kind requires, in order, and give it a row in the structure file.',
    flags: [
      { flag: '--kind <k>' }, { flag: '--band <b>' }, { flag: '--group <g>' },
      { flag: '--name "…"' }, { flag: '--order <n>' }, { flag: '--tags \'[…]\'' },
    ],
    note: '`--band` is a pattern\'s area under patterns; `--group` names the area the page sits in when the band or kind is split into several. `--order` is its place in that area, 1 first, the end when left out. The page is a draft until you say otherwise; a theme also gets its profile in learning-paths.json.',
  },
];

const SUPERSET: Readonly<Record<SupersetName, CliCommand>> = {
  backlinks: {
    name: 'backlinks', args: '<id>', group: 'read',
    desc: 'What points here: typed inbound edges plus the prose mentions that never became edges.',
    flags: [],
  },
  refs: {
    name: 'refs', args: '[<id>]', group: 'read',
    desc: 'What this page points AT: relations, prose links, theme members, mermaid clicks.',
    flags: [{ flag: '--file <path>' }],
    note: 'Read from the page and the data files as they stand, so an edit that changed what a page uses can be reconciled before anything is rebuilt.',
  },
  validate: {
    name: 'validate', args: '[<id>]', group: 'read',
    desc: 'Structural lint against the page shape. No argument validates every page.',
    flags: [{ flag: '--file <path>' }],
  },
  spec: {
    name: 'spec', args: '', group: 'read',
    desc: 'The operation table the command line, the MCP server and the HTTP server are built from: each operation\'s tool, title, description, arguments and their rules, annotations and example.',
    flags: [],
    note: 'With --json, the object itself (kb-cli/1 `spec`): what tools/list and the HTTP server\'s /openapi.json are built from. kb.mjs <command> --help prints one command\'s flags and rules.',
  },
  graph: {
    name: 'graph', args: '', group: 'read',
    desc: 'The whole link graph as one JSON document (kb-graph/1): every page, every typed edge with both sides\' notes, every tour and every prose mention.',
    flags: [],
    note: 'Always JSON: --json is accepted and changes nothing.',
  },
};

type ReadName = OpName | SupersetName;

const READ_ORDER: readonly ReadName[] = ['find', 'get', 'brief', 'related', 'backlinks', 'refs', 'ls', 'validate', 'record', 'graph', 'resolve', 'doc', 'spec'];

const isSuperset = (name: ReadName): name is SupersetName => CLI_SUPERSET.includes(name);

export const CLI_COMMANDS: readonly CliCommand[] = [
  ...READ_ORDER.map((name) => (isSuperset(name) ? SUPERSET[name] : commandOfOp(name))),
  ...WRITERS.map((w) => ({ ...w, flags: [...w.flags, REINDEX_FLAG] })),
  ...OPS.filter((o) => o.writes).map((o) => commandOfOp(o.name)),
];

export const RETIRED: Readonly<Record<string, string>> = {
  register: 'register is retired: a page reads at one depth, so there is no register to choose.',
  level: 'reading levels were retired: a page reads at one depth',
};

export const CLI_GLOBAL_FLAGS: readonly CliFlag[] = [
  { flag: '--json', desc: 'structured output instead of text' },
  { flag: '--diagrams', desc: 'keep the mermaid source, omitted by default as noise' },
];

export function flagName(flag: string): string {
  return (flag.split(' ')[0] as string).slice(2);
}

export function flagsOf(command: string): string[] {
  const own = CLI_COMMANDS.find((c) => c.name === command)?.flags ?? [];
  return [...new Set([...own, ...CLI_GLOBAL_FLAGS].map((f) => flagName(f.flag)))];
}

export const USAGE_HEADER = `kb.mjs — read the knowledge base without reading the pages whole.

The whole corpus is millions of tokens, far more than fits in a context window. This is the way in:
it reads the markdown under docs/ and the data files beside it, and returns the facts and the
prose, block by block.`;

export const EXIT_CODES = `Exit codes:
  0  done, including a search that found nothing
  1  a well-formed call the knowledge base refuses (fix the content): an unknown id or block, a check that found problems, a writer that refused
  2  a malformed call (fix the command): an unknown command or flag, a flag with no value, a missing id, query or required flag, a value of the wrong form`;

export function usageLine(name: string): string {
  const c = CLI_COMMANDS.find((x) => x.name === name) as CliCommand;
  return `kb.mjs ${c.name}${c.args === '' ? '' : ` ${c.args}`}${c.flags.filter((f) => f.hidden !== true).map((f) => ` [${f.flag}]`).join('')}`;
}

export function usageText(header = ''): string {
  const out = header === '' ? [] : [header, ''];
  const heads = {
    read: 'Reading:',
    write: '\nWriting (authoring goes through here, so the data stays well-formed):',
    index: '\nIndexing (writes the vector store, never a page):',
  } as const;
  for (const group of ['read', 'write', 'index'] as const) {
    out.push(heads[group]);
    for (const c of CLI_COMMANDS.filter((x) => x.group === group)) {
      out.push(`  ${usageLine(c.name)}`);
      out.push(`      ${c.desc}`);
      for (const f of c.flags) if (f.desc !== undefined && f.hidden !== true) out.push(`      ${f.flag}  ${f.desc}`);
      if (c.note !== undefined) out.push(`      ${c.note}`);
    }
  }
  out.push('');
  for (const f of CLI_GLOBAL_FLAGS) out.push(`  ${f.flag}${' '.repeat(Math.max(1, 12 - f.flag.length))}${f.desc as string}`);
  out.push('', EXIT_CODES);
  return out.join('\n');
}

const helpFlag = (flag: string, ...lines: string[]): string[] => [`  ${flag}`, ...lines.filter((l) => l !== '').map((l) => `      ${l}`)];

export function helpText(name: string): string {
  const c = CLI_COMMANDS.find((x) => x.name === name) as CliCommand;
  const op = opOf(name);
  const out = [`kb.mjs ${c.name}${op === undefined ? '' : ` — ${op.title}`}`, '', c.desc, ''];
  if (op !== undefined) out.push(op.description, '');
  out.push(`usage: ${usageLine(name)}`, '');
  if (op === undefined) {
    for (const f of c.flags.filter((x) => x.hidden !== true)) out.push(...helpFlag(f.flag, f.desc ?? ''));
  } else {
    out.push('Arguments, the same on the command line, as MCP tool arguments and as HTTP query or body keys:');
    const server = Object.entries(op.args).filter(([, arg]) => arg.servers === true);
    for (const [key, arg] of Object.entries(op.args).filter(([, a]) => a.servers !== true)) {
      const flag = key === op.positional?.arg ? `${op.positional.usage}  (${key})` : arg.type === 'boolean' ? `--${key}` : `--${key} ${argValueOf(arg)}`;
      const rule = [ruleOf(arg), op.required.includes(key) ? 'required' : '', arg.default === undefined ? '' : `default ${String(arg.default)}`].filter((x) => x !== '');
      out.push(...helpFlag(flag, arg.description, rule.join('; ')));
    }
    if (server.length > 0) {
      out.push('', 'MCP and HTTP only, since the command line prints every answer whole:');
      for (const [key, arg] of server) out.push(...helpFlag(key, arg.description, ruleOf(arg)));
    }
    const own = op.cli.flags.filter((f) => f.hidden !== true);
    if (own.length > 0) {
      out.push('', 'Command line only:');
      for (const f of own) out.push(...helpFlag(f.flag, f.desc ?? ''));
    }
  }
  if (c.note !== undefined) out.push(...(out.at(-1) === '' ? [] : ['']), c.note);
  if (op !== undefined) out.push('', 'Example:', `  ${cliLineOf(op, op.example)}`);
  return out.join('\n');
}

export function specText(): string {
  const out: string[] = [];
  for (const op of OPS) {
    out.push(`${op.name}  atlas_${op.name}  ${op.writes ? 'writes' : 'reads'}  ${op.title}`);
    const width = Math.max(...Object.keys(op.args).map((k) => k.length));
    for (const [key, arg] of Object.entries(op.args)) {
      const rule = [ruleOf(arg), op.required.includes(key) ? 'required' : '', arg.default === undefined ? '' : `default ${String(arg.default)}`].filter((x) => x !== '');
      out.push(`  ${key.padEnd(width)}  ${rule.join('; ')}`);
    }
    out.push('');
  }
  out.push('kb.mjs <op> --help prints one operation with its descriptions and an example; --json prints this table as data (kb-cli/1 spec).');
  return out.join('\n');
}
