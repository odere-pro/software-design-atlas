// node --test .claude/skills/kb-hazard-blocks/evals/check.test.mjs
// The first test is the regression check itself, one subtest a case. The others show that it can go red.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EVALS, ROOT, judge, line, loadCases, norm, pageText, readPage } from './check.mjs'

const cases = loadCases()
const run = (...args) => spawnSync(process.execPath, [join(EVALS, 'check.mjs'), ...args], { encoding: 'utf8' })
const has = rev => { try { execFileSync('git', ['cat-file', '-e', `${rev}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true } catch { return false } }

test('no fault of a case is back on its page', async t => {
  for (const c of cases) await t.test(c.id, () => {
    const r = judge(c, readPage(c), { ownPages: true })
    assert.equal(r.back.length + r.lost.length, 0, line(c, r))
  })
})

test('every quote is found at the commit before the fix, so the check can see it', async t => {
  for (const c of cases) await t.test(c.id, { skip: !has(c.before) && 'commit not in this clone' }, () => {
    const text = readPage(c, { before: true })
    assert.deepEqual(c.faults.filter(f => !text.includes(norm(f.quote))).map(f => f.key), [])
  })
})

test('a page file with a quote put back exits 1 and names the fault; without it, 0', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hazard-evals-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const c = cases[0], f = c.faults.find(x => x.must_be_gone && !x.quote_may_stay)
  const words = f.quote.split(' ')
  writeFileSync(join(dir, `${c.id}.md`), 'A clean page.\n')
  assert.equal(run(c.id, '--dir', dir).status, 0)
  writeFileSync(join(dir, `${c.id}.md`), `A page.\n\n- **${words.slice(0, 3).join(' ')}** ${words.slice(3).join('\n')}\n`)
  const red = run(c.id, '--dir', dir)
  assert.equal(red.status, 1)
  assert.match(red.stdout, new RegExp(`^RED .*BACK: ${f.key} `))
})

test('a relation note is read from the data file, not from the generated block', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hazard-evals-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const c = cases.find(x => x.faults.some(f => f.section === 'relationships'))
  const f = c.faults.find(x => x.section === 'relationships')
  mkdirSync(join(dir, 'docs/hazards'), { recursive: true })
  mkdirSync(join(dir, 'docs/data'), { recursive: true })
  const block = `<!-- relationships:start -->\n- ${f.quote}\n<!-- relationships:end -->\n`
  const notes = note_a => writeFileSync(join(dir, 'docs/data/relations.json'), JSON.stringify({ relations: [{ a: c.id, verb: 'x', b: 'y', note_a, note_b: '' }] }))
  writeFileSync(join(dir, `docs/hazards/${c.id}.md`), block)
  notes('A new note')
  assert.equal(run(c.id, '--dir', dir).status, 0)
  notes(f.quote)
  assert.equal(run(c.id, '--dir', dir).status, 1)
})

test('a lost repair is red on the own page only; a missing page or an unknown case exits 2', () => {
  const c = { id: 'p', faults: [{ key: 'k1', quote: 'old words', must_be_gone: true, quote_may_stay: 'a gap', repair_on_page: 'new words' }] }
  const text = pageText('p', 'Old **words**.', null)
  assert.deepEqual(judge(c, text, { ownPages: true }).lost.map(f => f.key), ['k1'])
  assert.deepEqual([judge(c, text).lost.length, judge(c, text).back.length, judge(c, text).stays.length], [0, 0, 1])
  assert.equal(run('--dir', join(tmpdir(), 'no-such-folder')).status, 2)
  assert.equal(run('no-such-case').status, 2)
})

test('the other data files hold their shape', () => {
  const read = f => JSON.parse(readFileSync(join(EVALS, f), 'utf8'))
  for (const q of read('triggers.json')) {
    assert.equal(typeof q.query, 'string')
    assert.equal(q.should_trigger, q.owner === 'kb-hazard-blocks', q.query)
  }
  const checks = read('never.json').checks
  assert.equal(new Set(checks.map(c => c.name)).size, checks.length)
  for (const c of checks) for (const k of ['question', 'page', 'old', 'fix_wrote', 'why_wrong', 'good_repair']) assert.ok(c[k], `${c.name}: ${k}`)
})
