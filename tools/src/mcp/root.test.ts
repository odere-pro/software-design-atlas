/** root.ts: the `--root` parse, the help and misuse paths, and the tree check. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { misuse, rootOf, STRUCTURE_FILE, type RootIo } from './root.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tree(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'root-'));
  dirs.push(d);
  fs.mkdirSync(path.join(d, 'docs/data'), { recursive: true });
  fs.writeFileSync(path.join(d, STRUCTURE_FILE), '{}');
  return d;
}

function streams(extra: Partial<RootIo> = {}): { io: RootIo; out: () => string; err: () => string } {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = '';
  let err = '';
  stdout.on('data', (c: Buffer) => (out += c.toString()));
  stderr.on('data', (c: Buffer) => (err += c.toString()));
  return { io: { stdout, stderr, tag: 't', usage: 'usage: t', help: () => 'HELP', ...extra }, out: () => out, err: () => err };
}

describe('misuse', () => {
  it('writes the tagged text and the usage, and answers 2', () => {
    const s = streams();
    expect(misuse(s.io, 'why')).toBe(2);
    expect(s.err()).toBe('t: why\nusage: t\n');
  });
});

describe('rootOf', () => {
  it('takes --root over KB_ROOT', () => {
    const a = tree();
    const b = tree();
    expect(rootOf(['--root', a], { KB_ROOT: b }, streams().io)).toEqual({ root: a });
  });

  it('falls back to KB_ROOT when no flag is given', () => {
    const b = tree();
    expect(rootOf([], { KB_ROOT: b }, streams().io)).toEqual({ root: b });
  });

  it('prints the help and answers 0, in argument order', () => {
    for (const flag of ['--help', '-h']) {
      const s = streams();
      expect(rootOf([flag], {}, s.io)).toEqual({ code: 0 });
      expect(s.out()).toBe('HELP\n');
    }
  });

  it('refuses an unknown argument', () => {
    const s = streams();
    expect(rootOf(['--nope'], {}, s.io)).toEqual({ code: 2 });
    expect(s.err()).toContain('t: unknown argument: --nope');
  });

  it('refuses a flag without its value', () => {
    const s = streams();
    expect(rootOf(['--root'], {}, s.io)).toEqual({ code: 2 });
    expect(s.err()).toContain('t: --root needs a value');
  });

  it('steps over a declared value flag and still reads --root', () => {
    const a = tree();
    const io = streams({ valueFlags: new Set(['--port']) }).io;
    expect(rootOf(['--port', '1', '--root', a], {}, io)).toEqual({ root: a });
    const s = streams({ valueFlags: new Set(['--port']) });
    expect(rootOf(['--port'], {}, s.io)).toEqual({ code: 2 });
    expect(s.err()).toContain('--port needs a value');
  });

  it('refuses a root without a knowledge base', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'root-'));
    dirs.push(empty);
    const s = streams();
    expect(rootOf(['--root', empty], {}, s.io)).toEqual({ code: 2 });
    expect(s.err()).toContain('holds no knowledge base');
  });
});
