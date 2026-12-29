import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { serveDist, type ServedDist } from './serve-dist.js';

let dir: string;
let site: ServedDist;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-serve-'));
  const dist = path.join(dir, 'dist');
  fs.mkdirSync(path.join(dist, 'a'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(dist, 'index.html'), 'home');
  fs.writeFileSync(path.join(dist, 'a/page.html'), 'page');
  fs.writeFileSync(path.join(dist, '404.html'), 'missing');
  site = await serveDist(dist, '/atlas/');
});

afterAll(async () => {
  await site.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ask = async (rel: string, init?: RequestInit): Promise<string> => {
  const answer = await fetch(new URL(rel, site.address), init);
  return `${String(answer.status)} ${await answer.text()}`;
};

it('serves the site under its base', async () => {
  expect(await ask('')).toBe('200 home');
  expect(await ask('a/page.html?q=1')).toBe('200 page');
});

it('answers a missing address with the not-found page and status 404', async () => {
  expect(await ask('a/none.html')).toBe('404 missing');
  expect(await ask('a')).toBe('404 missing');
  expect(await ask('/index.html')).toBe('404 missing');
  expect(await ask('%E0%A4%A')).toBe('404 missing');
});

it('keeps to the built folder and to reads', async () => {
  expect(await ask('..%2fsecret.txt')).toBe('404 missing');
  expect(await ask('', { method: 'POST' })).toBe('405 ');
});
