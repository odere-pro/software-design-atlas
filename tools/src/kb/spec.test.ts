/**
 * The kb.mjs command surface: every command once, `register` retired, the
 * usage printed from the one list, and the flag names the argument parser is
 * handed read out of it.
 */

import { describe, expect, it } from 'vitest';

import { CLI_SUPERSET, OPS, type OpName } from './ops.js';
import { CLI_COMMANDS, CLI_GLOBAL_FLAGS, commandOfOp, EXIT_CODES, flagName, flagsOf, helpText, RETIRED, specText, USAGE_HEADER, usageLine, usageText } from './spec.js';

describe('the command surface', () => {
  it('carries each command once, in reading-then-writing order, and retires register and level', () => {
    const names = CLI_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(['find', 'get', 'brief', 'related', 'backlinks', 'refs', 'ls', 'validate', 'record', 'graph', 'resolve', 'doc', 'spec', 'set', 'wild', 'production', 'explain', 'examples', 'usecases', 'link', 'unlink', 'new', 'reindex']);
    expect(CLI_COMMANDS.find((c) => c.name === 'link')?.flags.map((f) => f.flag)).toEqual(expect.arrayContaining(['--group "…"', '--group-back "…"']));
    expect(Object.keys(RETIRED)).toEqual(['register', 'level']);
    expect(CLI_GLOBAL_FLAGS.map((f) => f.flag)).toEqual(['--json', '--diagrams']);
  });

  it('prints the usage: reading first, then writing, then indexing, then the global flags, then the exit codes', () => {
    const text = usageText(USAGE_HEADER);
    expect(text.startsWith(USAGE_HEADER)).toBe(true);
    expect(text.indexOf('Reading:')).toBeLessThan(text.indexOf('Writing'));
    expect(text.indexOf('Writing')).toBeLessThan(text.indexOf('Indexing'));
    expect(text).toContain('  kb.mjs ls [--kind <kind>] [--band <band>] [--tag <tag>]');
    expect(text).toContain('      --block <a,b>  only these blocks, comma-separated, such as usage or usage,tradeoffs');
    // An alias is taken and never printed.
    expect(text).not.toContain('--n <n>');
    expect(text).toContain('\n  --json      structured output instead of text');
    expect(text.indexOf('--diagrams')).toBeLessThan(text.indexOf('Exit codes:'));
    expect(text.endsWith(EXIT_CODES)).toBe(true);
    expect(text).not.toContain('register');
  });

  it('says what each exit code means: 0 done, 1 a well-formed call the KB refuses, 2 a malformed call', () => {
    expect(EXIT_CODES.split('\n').map((l) => l.trim().slice(0, 1))).toEqual(['E', '0', '1', '2']);
    expect(EXIT_CODES).toContain('1  a well-formed call the knowledge base refuses (fix the content): an unknown id or block, a check that found problems, a writer that refused');
    expect(EXIT_CODES).toContain('2  a malformed call (fix the command): an unknown command or flag, a flag with no value, a missing id, query or required flag, a value of the wrong form');
  });

  it('prints no header when none is given', () => {
    expect(usageText().startsWith('Reading:')).toBe(true);
  });

  it('says what the retrieval commands print: the records as JSON, one per line with --all, and the exit code of a citation check', () => {
    const text = usageText();
    expect(text).toContain('      --all  every page, one compact record per line in `ls` order (JSON Lines), in place of one id');
    expect(text).toContain('      --block <a,b>  only these blocks, comma-separated, such as tradeoffs or usage,tradeoffs; the record\'s `scope` lists the ones kept');
    expect(text).toContain('Always JSON: --json is accepted and changes nothing.');
    expect(text).toContain('Exit 0 when every ref is ok, and 1 when any is not, with --json too; a ref with no # is exit 2.');
    // They read; none writes.
    for (const name of ['record', 'graph', 'resolve']) expect(CLI_COMMANDS.find((c) => c.name === name)?.group, name).toBe('read');
  });

  it('writes a command’s signature once, for the usage and for every usage error that repeats it', () => {
    expect(usageLine('find')).toBe('kb.mjs find <query…> [--kind <kind>] [--band <band>] [--limit <5>] [--lane <keyword|hybrid>] [--fields <a,b>] [--tag <tag>] [--store <spec>] [--embed <spec>]');
    expect(usageLine('brief')).toBe('kb.mjs brief <query…> [--limit <3>] [--kind <kind>] [--band <band>] [--tag <tag>] [--theme <id>]');
    expect(usageLine('link')).toBe('kb.mjs link <from> <verb> <to> [--note "…"] [--note-back "…"] [--group "…"] [--group-back "…"] [--maps <row-id>] [--reindex]');
    expect(usageLine('unlink')).toBe('kb.mjs unlink <a> <b> [--reindex]');
    // `ls` has no positional, so no extra space after its name; `related` has no flags, so no brackets.
    expect(usageLine('ls')).toBe('kb.mjs ls [--kind <kind>] [--band <band>] [--tag <tag>]');
    expect(usageLine('doc')).toBe('kb.mjs doc <doc>');
    expect(usageLine('reindex')).toBe('kb.mjs reindex [<id>…] [--dry] [--store <spec>] [--embed <spec>]');
    expect(usageLine('related')).toBe('kb.mjs related <id>');
    // The retrieval commands: a block list, a flag that takes no id, no flags at all, and one or more refs.
    expect(usageLine('record')).toBe('kb.mjs record <id> [--block <a,b>] [--all]');
    expect(usageLine('graph')).toBe('kb.mjs graph');
    expect(usageLine('resolve')).toBe('kb.mjs resolve <ref…>');
    // The block writers take JSON lists, each flag string one shell word after its name.
    expect(usageLine('examples')).toBe('kb.mjs examples <id> [--good \'[{"lead":"…","note":"…","sketch":{"lang":"…","code":"…"}}]\'] [--bad \'[{"lead":"…","note":"…"}]\'] [--reindex]');
    expect(usageLine('usecases')).toBe('kb.mjs usecases <id> [--items \'[{"lead":"…","note":"…"}]\'] [--reindex]');
    for (const name of ['examples', 'usecases']) {
      for (const f of CLI_COMMANDS.find((c) => c.name === name)?.flags ?? []) if (f.flag !== '--reindex') expect(f.flag.split(' '), f.flag).toHaveLength(2);
    }
    // The usage holds the line of every command, so a flag added to a command is in both at once.
    const lines = usageText().split('\n');
    for (const c of CLI_COMMANDS) expect(lines, c.name).toContain(`  ${usageLine(c.name)}`);
  });
});

describe('the flag names', () => {
  it('reads a flag’s name from its usage string, whatever follows it', () => {
    expect(flagName('--tag <t>')).toBe('tag');
    expect(flagName('--aliases \'["CB"]\'')).toBe('aliases');
    expect(flagName('--favourite true|false')).toBe('favourite');
    expect(flagName('--example-lang <lang>')).toBe('example-lang');
    expect(flagName('--note "…"')).toBe('note');
    expect(flagName('--json')).toBe('json');
  });

  it('gives every flag of every command a plain lower-case name, once per command', () => {
    for (const c of CLI_COMMANDS) {
      const names = flagsOf(c.name);
      for (const n of names) expect(n, `${c.name} ${n}`).toMatch(/^[a-z][a-z-]*$/);
      expect(new Set(names).size, c.name).toBe(names.length);
    }
  });

  it('gives a command its own flags, then the global ones, and an unknown word the global ones alone', () => {
    expect(flagsOf('find')).toEqual(['kind', 'band', 'limit', 'lane', 'fields', 'tag', 'n', 'store', 'embed', 'json', 'diagrams']);
    expect(flagsOf('brief')).toEqual(['limit', 'kind', 'band', 'tag', 'theme', 'n', 'json', 'diagrams']);
    // `get` names --diagrams itself and takes it as a global: it is listed once.
    expect(flagsOf('get')).toEqual(['block', 'diagrams', 'json']);
    expect(flagsOf('related')).toEqual(['json', 'diagrams']);
    expect(flagsOf('record')).toEqual(['block', 'all', 'json', 'diagrams']);
    expect(flagsOf('graph')).toEqual(['json', 'diagrams']);
    expect(flagsOf('resolve')).toEqual(['json', 'diagrams']);
    expect(flagsOf('set')).toEqual(['aliases', 'tags', 'solves', 'asks', 'essence', 'favourite', 'reindex', 'json', 'diagrams']);
    expect(flagsOf('examples')).toEqual(['good', 'bad', 'reindex', 'json', 'diagrams']);
    expect(flagsOf('usecases')).toEqual(['items', 'reindex', 'json', 'diagrams']);
    expect(flagsOf('reindex')).toEqual(['dry', 'store', 'embed', 'json', 'diagrams']);
    expect(flagsOf('frobnicate')).toEqual(['json', 'diagrams']);
  });

  it('declares the lane flags on find, which says where each defaults from and that a store makes hybrid the default', () => {
    const find = CLI_COMMANDS.find((c) => c.name === 'find');
    const desc = (flag: string): string | undefined => find?.flags.find((f) => flagName(f.flag) === flag)?.desc;
    expect(desc('lane')).toMatch(/^keyword: .*\. hybrid: /);
    expect(desc('store')).toContain('sqlite:<path> or file:<path>; ATLAS_RAG_STORE when left out');
    expect(desc('embed')).toContain('ATLAS_RAG_EMBED when left out, else what the store records');
    expect(find?.note).toMatch(/^A store, from --store or ATLAS_RAG_STORE, makes hybrid the default lane\./);
    for (const flag of ['lane', 'store', 'embed']) expect(flagsOf('brief'), flag).not.toContain(flag);
  });

  it('declares --n on find, which reads it, as it does on brief', () => {
    for (const name of ['find', 'brief']) {
      expect(CLI_COMMANDS.find((c) => c.name === name)?.flags.map((f) => f.flag), name).toContainEqual(expect.stringMatching(/^--n </));
    }
  });
});

describe('the commands built from the operation table', () => {
  it('gives each operation a command whose flags are its arguments, then the flags only the command line takes', () => {
    for (const op of OPS) {
      const c = commandOfOp(op.name);
      const own = Object.entries(op.args).filter(([k, a]) => k !== op.positional?.arg && k !== 'json' && a.servers !== true).map(([k]) => k);
      expect(c.flags.slice(0, own.length).map((f) => flagName(f.flag)), op.name).toEqual(own);
      expect(c.flags.slice(own.length), op.name).toEqual(op.cli.flags);
      expect(c.group, op.name).toBe(op.writes ? 'index' : 'read');
      expect(CLI_COMMANDS.find((x) => x.name === op.name), op.name).toEqual(c);
    }
    expect(() => commandOfOp('nope' as OpName)).toThrow('no operation nope');
  });

  it('takes --n as a hidden alias of --limit on find and brief, and lists the superset beside the operations', () => {
    for (const name of ['find', 'brief']) expect(CLI_COMMANDS.find((c) => c.name === name)?.flags.find((f) => f.flag === '--n <n>')?.hidden, name).toBe(true);
    // The alias and the store flags are each written once and shared: --n names the argument it stands for.
    const flag = (cmd: string, name: string): unknown => CLI_COMMANDS.find((c) => c.name === cmd)?.flags.find((f) => flagName(f.flag) === name);
    expect(flag('find', 'n')).toBe(flag('brief', 'n'));
    expect(flag('find', 'n')).toMatchObject({ alias: 'limit' });
    for (const name of ['store', 'embed']) expect(flag('find', name), name).toBe(flag('reindex', name));
    const ops = new Set<string>(OPS.map((o) => o.name));
    const reads = CLI_COMMANDS.filter((c) => c.group === 'read' && !ops.has(c.name)).map((c) => c.name);
    expect(reads).toEqual([...CLI_SUPERSET]);
  });
});

describe('the help and the spec, from the table', () => {
  it('prints an operation\'s title, description, usage, each argument with its rule, required and default, its own flags, its caveat and one example', () => {
    const text = helpText('find');
    const find = OPS.find((o) => o.name === 'find');
    expect(text.split('\n')[0]).toBe('kb.mjs find — Find pages for a problem');
    expect(text).toContain(find?.description);
    expect(text).toContain(`usage: ${usageLine('find')}`);
    expect(text).toContain('  <query…>  (q)\n      The symptom, problem or question, in plain words.\n      text, 1 to 2000 characters; required');
    expect(text).toContain('  --limit <5>\n      The most pages to return, 1 to 50; 5 when left out.\n      a whole number from 1 to 50; default 5');
    expect(text).toContain('Command line only:\n  --store <spec>');
    expect(text).not.toContain('--n <n>');
    expect(text.endsWith('Example:\n  node scripts/kb.mjs find "one slow dependency blocks my threads" --json')).toBe(true);
    for (const o of OPS) for (const [key, arg] of Object.entries(o.args)) if (arg.servers !== true) expect(helpText(o.name), `${o.name} ${key}`).toMatch(new RegExp(`--${key}\\b|\\(${key}\\)`));
  });

  it('names an argument only the servers take apart from the flags, and the command line refuses it as one', () => {
    for (const name of ['get', 'record', 'ls']) {
      expect(helpText(name), name).toContain('MCP and HTTP only, since the command line prints every answer whole:\n  full\n      The whole answer, however long,');
      expect(flagsOf(name), name).not.toContain('full');
    }
    expect(helpText('find')).not.toContain('MCP and HTTP only');
  });

  it('prints a command that is no operation as its usage entry, with one blank line before its caveat', () => {
    expect(helpText('graph')).toBe(`kb.mjs graph\n\n${CLI_COMMANDS.find((c) => c.name === 'graph')?.desc as string}\n\nusage: kb.mjs graph\n\nAlways JSON: --json is accepted and changes nothing.`);
    expect(helpText('refs')).toContain('  --file <path>');
  });

  it('prints the spec as one block per operation: its name, tool, whether it writes, title, and each argument\'s rule', () => {
    const text = specText();
    expect(text.split('\n')[0]).toBe('find  atlas_find  reads  Find pages for a problem');
    expect(text).toContain('reindex  atlas_reindex  writes  Reindex the vector store');
    expect(text).toContain('  limit   a whole number from 1 to 50; default 5');
    expect(text.split('\n').filter((l) => /^[a-z]+ {2}atlas_/.test(l))).toHaveLength(OPS.length);
  });
});
