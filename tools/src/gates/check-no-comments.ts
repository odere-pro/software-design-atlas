import fs from 'node:fs';
import path from 'node:path';

import { commentsOf, type Comment } from '../lib/comments.js';
import { gitFiles } from '../lib/exec.js';
import { main, type GateSpec } from '../lib/gate.js';

export const HELD: readonly string[] = ['.claude/', '.githooks/', '.github/', 'Makefile', 'scripts/', 'site/', 'tests/', 'tools/'];

export const LICENCES: readonly { readonly file: string; readonly opens: string }[] = [
  { file: '.claude/skills/kb-ste/ste.mjs', opens: '// Ported from ste_check.py, ste_prose.py and ste_rules.py of the house-rules plugin,' },
];

const WORKFLOWS = '.github/workflows/';
const VERSION_PIN = /^# v\d+(?:\.\d+)*$/;
const REFERENCE = /^\/\/\/\s*<reference\s/;
const QUOTED_CHARS = 60;

export interface Block {
  readonly line: number;
  readonly text: string;
}

export function blocksOf(text: string, comments: readonly Comment[]): Block[] {
  const blocks: Block[] = [];
  let end = -1;
  for (const c of comments) {
    const joined = end !== -1 && /^[^\S\n]*\n[^\S\n]*$/.test(text.slice(end, c.start));
    const last = blocks.at(-1);
    if (joined && last !== undefined) blocks[blocks.length - 1] = { line: last.line, text: `${last.text}\n${c.text}` };
    else blocks.push({ line: c.line, text: c.text });
    end = c.end;
  }
  return blocks;
}

export function isAllowed(file: string, block: Block): boolean {
  if (LICENCES.some((l) => l.file === file && block.text.startsWith(l.opens))) return true;
  if (file.startsWith(WORKFLOWS) && VERSION_PIN.test(block.text.trim())) return true;
  return block.text.split('\n').every((line) => REFERENCE.test(line));
}

const excerpt = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > QUOTED_CHARS ? `${flat.slice(0, QUOTED_CHARS)}…` : flat;
};

export const spec: GateSpec = {
  name: 'no-comments',
  usage: 'usage: check-no-comments',

  run(ctx) {
    let files = 0;
    let comments = 0;
    for (const held of HELD) {
      const listed = gitFiles(ctx.root, [held]).filter((f) => fs.existsSync(path.join(ctx.root, f)));
      let readable = 0;
      for (const file of listed) {
        const text = fs.readFileSync(path.join(ctx.root, file), 'utf8');
        const found = commentsOf(file, text);
        if (found === null) continue;
        readable += 1;
        for (const block of blocksOf(text, found).filter((b) => !isAllowed(file, b))) {
          comments += 1;
          ctx.fail(
            file,
            `comment "${excerpt(block.text)}": move a reason to the AGENTS.md of the folder and open work to its TODO.md, then delete the comment`,
            block.line,
          );
        }
      }
      files += readable;
      if (readable === 0) ctx.failLine(`HELD names "${held}", which holds no code file to read`);
    }
    return `[no-comments] ${comments} comments in ${files} code files of ${HELD.length} held paths`;
  },
};

main(spec, import.meta.url);
