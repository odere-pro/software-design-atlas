// node --test .claude/skills/kb-ste/ste.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { proseBlocks, scan } from './ste.mjs'

const SCRIPT = fileURLToPath(new URL('./ste.mjs', import.meta.url))
// A git hook sets GIT_DIR and friends, which would point the temp repo at this one.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
const sentence = n => Array.from({ length: n }, () => 'word').join(' ') + '.'

function sandbox(t, text) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-ste-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'page.md'), text)
  return dir
}
const ste = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, 'page.md', ...args], { cwd, env, encoding: 'utf8' })
const row = (cwd, ...args) => JSON.parse(ste(cwd, '--json', ...args).stdout)[0]

const long = Array.from({ length: 40 }, (_, i) => `W${i}`).join(' ') + '.'
const kinds = f => f.findings.map(x => x.kind)

test('front matter, fences, tables, headings and generated blocks are not prose', () => {
  const text = ['---', `description: "${long}"`, '---', '# Title', '```', long, '```', `| ${long} |`,
    '<!-- relationships:start -->', long, '<!-- relationships:end -->', 'Short line.'].join('\n')
  assert.deepEqual(proseBlocks(text).map(b => b.text), ['Short line.'])
})

test('a sentence over the limit is a finding at its block line; 35 words is not', () => {
  const ok = Array.from({ length: 35 }, () => 'word').join(' ') + '.'
  const r = scan(`# H\n\n${ok} ${long}\n`)
  assert.deepEqual(kinds(r), ['sentence-length'])
  assert.equal(r.findings[0].line, 3)
  assert.equal(r.sentences, 2)
})

test('a numbered step keeps the 20-word step limit', () => {
  const step = '1. ' + Array.from({ length: 22 }, () => 'go').join(' ') + '.'
  assert.deepEqual(kinds(scan(step)), ['sentence-length'])
})

test('contractions, Latin abbreviations and undefined abbreviations are found; code spans are not', () => {
  const r = scan("It doesn't fail, e.g. on QPS. Use `can't` here.")
  assert.deepEqual(kinds(r), ['contraction', 'latin-abbreviation', 'undefined-abbreviation'])
})

test('an abbreviation defined at first use, or known, is not a finding', () => {
  assert.deepEqual(kinds(scan('Queries per second (QPS) rise. QPS then falls.')), [])
  assert.deepEqual(kinds(scan('Use SQS.', { known: new Set(['SQS']) })), [])
})

test('modal verbs are reported only when asked for', () => {
  assert.deepEqual(kinds(scan('It might fail.')), [])
  assert.deepEqual(kinds(scan('It might fail.', { kinds: ['modal-verb'] })), ['modal-verb'])
})

test('without a profile the limit is 35, modals are not checked and the output has no verdict', t => {
  const dir = sandbox(t, `${sentence(30)} It might fail.\n`)
  const run = ste(dir)
  assert.equal(run.status, 0)
  assert.equal(run.stdout, 'page: 0 findings {} in 2 sentences (limit 35)\n')
  assert.deepEqual(Object.keys(row(dir)), ['id', 'path', 'sentences', 'counts', 'findings'])
})

test('the kb profile prints a modal but passes the page', t => {
  const dir = sandbox(t, 'It might fail.\n')
  const run = ste(dir, '--profile', 'kb')
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^page\.md:1: SD-3\.7 modal-verb 'might'/)
  assert.match(run.stdout, /\(limit 25\): pass, 1 modal \(advisory\)\n$/)
  const { pass, modals } = row(dir, '--profile', 'kb', '--summary')
  assert.deepEqual({ pass, modals }, { pass: true, modals: 1 })
})

test('the kb profile fails a sentence of 26 words, and a step of 21', t => {
  assert.equal(ste(sandbox(t, sentence(25)), '--profile', 'kb').status, 0)
  assert.equal(ste(sandbox(t, `1. ${sentence(21)}`), '--profile', 'kb').status, 1)
  const dir = sandbox(t, `${sentence(26)} It might fail.\n`)
  const run = ste(dir, '--profile', 'kb')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /: fail, 1 modal \(advisory\)\n$/)
  assert.equal(row(dir, '--profile', 'kb').pass, false)
})

test('an explicit --limit or --kinds wins over the profile', t => {
  const dir = sandbox(t, `${sentence(26)} It might fail.\n`)
  assert.equal(ste(dir, '--profile', 'kb', '--limit', '30').status, 0)
  assert.deepEqual(row(dir, '--profile', 'kb', '--kinds', 'contraction').counts, {})
})

test('--base works under the kb profile', t => {
  const dir = sandbox(t, `${sentence(26)}\n`)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, env, stdio: 'ignore' })
  git('init')
  git('add', 'page.md')
  git('commit', '-m', 'page')
  writeFileSync(join(dir, 'page.md'), 'It might fail.\n')
  const run = ste(dir, '--profile', 'kb', '--base', 'HEAD', '--summary')
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^page: 1 → 1 findings .*: pass, 1 modal \(advisory\)\n$/)
  assert.equal(row(dir, '--profile', 'kb', '--base', 'HEAD').base.total, 1)
})

test('an unknown or missing profile is misuse', t => {
  const dir = sandbox(t, 'Fine.\n')
  for (const args of [['--profile', 'nope'], ['--profile'], ['--profile', 'toString']]) assert.equal(ste(dir, ...args).status, 2)
})
