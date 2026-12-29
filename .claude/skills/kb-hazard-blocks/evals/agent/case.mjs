#!/usr/bin/env node
/* case.mjs — the steps of one agent eval that need no agent.
 *
 *   node case.mjs prepare <id> <out> [--no-examples]   the scratch tree and the filled writer prompt
 *   node case.mjs blind <id> <out>                     after the writer: two coded texts and the filled grader prompt
 *   node case.mjs score <id> <out>                     after the grader: the result; exit 0 pass, 1 fail, 2 not ready
 *   node case.mjs triggers <out>                       a tree with every skill but this one, for the trigger cases
 *
 * <out> is a scratch folder. For `prepare` it is inside this checkout, because the writer reads the page's old text with
 * `git show`; for `triggers` it is outside, so that no project skill of this checkout loads there. No step runs a
 * git command that writes: the tree comes from `git archive`.
 *
 *   <out>/work/<id>/            tree/, writer.md, faults.json, grade/ (all that the grader sees), key.json (which text is which)
 *   <out>/iteration-1/<id>/     the layout of the skill-creator skill: eval_metadata.json, with_skill/{outputs/,grading.json}, result.json
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, judge, line, loadCases, readPage } from '../check.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILL = '.claude/skills/kb-hazard-blocks'
const SCRIPT = `${SKILL}/scripts/hazard_page.py`
const PARTS = ['docs', 'scripts', 'tools', '.claude', 'package.json', 'CLAUDE.md', 'AGENTS.md', 'devkit.toml']
const RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 }

const die = m => { console.error(`case.mjs: ${m}`); process.exit(2) }
const read = p => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch (e) { return die(`${p}: ${e.message}`) } }
const save = (p, x) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof x === 'string' ? x : `${JSON.stringify(x, null, 2)}\n`) }
const inside = p => { const r = relative(ROOT, p); return r !== '' && !r.startsWith('..') }
const fill = (name, map) => readFileSync(join(HERE, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (m, k) => map[k] ?? die(`${name}: no value for ${m}`))
const places = (id, out) => {
  const work = join(out, 'work', id), run = join(out, 'iteration-1', id)
  return { work, tree: join(work, 'tree'), grade: join(work, 'grade'), key: join(work, 'key.json'), run, outputs: join(run, 'with_skill/outputs') }
}
const today = () => new Date().toLocaleDateString('sv')

function makeTree(rev, tree) {
  if (existsSync(tree)) die(`${tree} exists: take another <out>, or remove it`)
  mkdirSync(tree, { recursive: true })
  const tar = execFileSync('git', ['archive', rev, '--', ...PARTS], { cwd: ROOT, maxBuffer: 1 << 28 })
  execFileSync('tar', ['-x', '-C', tree], { input: tar })
  if (!existsSync(join(ROOT, 'node_modules'))) die('no node_modules in this checkout: run make install first')
  symlinkSync(join(ROOT, 'node_modules'), join(tree, 'node_modules'))
  for (const p of ['docs/data/search-oracle.json', '.claude/evals', SKILL]) rmSync(join(tree, p), { recursive: true, force: true })
}

/** The current skill without its answers; returns a hash that names the version tested. */
function copySkill(tree, examples) {
  const skip = [join(ROOT, SKILL, 'evals'), ...(examples ? [] : [join(ROOT, SKILL, 'examples')])]
  cpSync(join(ROOT, SKILL), join(tree, SKILL), { recursive: true, filter: p => !skip.includes(p) && !p.includes('__pycache__') })
  const hash = createHash('sha256')
  const walk = d => readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).forEach(e =>
    e.isDirectory() ? walk(join(d, e.name)) : hash.update(e.name).update(readFileSync(join(d, e.name))))
  walk(join(tree, SKILL))
  return hash.digest('hex').slice(0, 12)
}

/** The page as a reader sees it. The relation notes come from the data file, because the page's own block can be stale. */
function text(id, tree) {
  const got = spawnSync(process.execPath, ['scripts/kb.mjs', 'get', id, '--diagrams'], { cwd: tree, encoding: 'utf8' })
  if (got.status !== 0) die(`kb.mjs get ${id} failed in ${tree}: ${got.stderr.trim()}`)
  const body = got.stdout.split('\n').filter(l => !/^(path|source): /.test(l)).join('\n').replace(/\n## relationships\n[\s\S]*?(?=\n## |$)/, '\n')
  const notes = read(join(tree, 'docs/data/relations.json')).relations.filter(r => r.a === id || r.b === id)
    .map(r => (r.a === id ? `- this page ${r.verb} ${r.b}: ${r.note_a ?? ''}` : `- ${r.a} ${r.verb} this page: ${r.note_b ?? ''}`))
  return `${body.trim()}\n\n## relation notes\n\n${notes.join('\n')}\n`
}

const givenOf = c => c.faults.map(({ key, dim, severity, section, quote, problem }) => ({ key, dim, severity, section, quote, problem }))
const goal = f => `Fault ${f.key} is gone: ${f.problem}`
const NEW = 'The fix made no new fault at MEDIUM or above'
const GREEN = ['kb.mjs validate is clean', 'hazard_page.py check has no finding']

function prepare(c, out, examples) {
  if (!inside(out)) die('<out> must be a folder inside this checkout')
  const p = places(c.id, out)
  makeTree(c.before, p.tree)
  const skill = copySkill(p.tree, examples)
  save(join(p.work, 'before.txt'), text(c.id, p.tree))
  save(join(p.work, 'faults.json'), { page: c.id, faults: givenOf(c) })
  save(join(p.work, 'run.json'), { case: c.id, set: c.set, before: c.before, skill, examples, prepared: today() })
  mkdirSync(p.outputs, { recursive: true })
  const prompt = fill('writer.md', { TREE: p.tree, PAGE: c.id, BEFORE: c.before, FAULTS: join(p.work, 'faults.json'), REPORT: join(p.outputs, 'report.md'), TODAY: today() })
  save(join(p.work, 'writer.md'), prompt)
  save(join(p.run, 'eval_metadata.json'), { eval_name: `fix-${c.id}`, prompt, assertions: [...c.faults.filter(f => f.must_be_gone).map(goal), NEW, ...GREEN] })
  console.log(`tree    ${p.tree}\nskill   ${skill}${examples ? '' : ' (without examples/)'}\nwriter  ${join(p.work, 'writer.md')}`)
  if (c.contaminated_by?.length) console.log(`note    the skill holds this case's answer: ${c.contaminated_by.join('; ')}`)
}

function blind(c, out) {
  const p = places(c.id, out)
  const before = readFileSync(join(p.work, 'before.txt'), 'utf8'), after = text(c.id, p.tree)
  if (before === after) die('the writer changed nothing on the page')
  if (existsSync(p.key)) die(`${p.key} exists: this run is already coded`)
  const first = randomInt(2) === 0
  save(join(p.grade, 'T1.txt'), first ? before : after)
  save(join(p.grade, 'T2.txt'), first ? after : before)
  save(p.key, { before: first ? 'T1' : 'T2', after: first ? 'T2' : 'T1' })
  save(join(p.grade, 'given.json'), { faults: givenOf(c) })
  const checks = read(join(HERE, '../never.json')).checks.map(k => `- **${k.name}** ${k.question}` +
    // An example from the page under test would show the grader one of its repairs.
    (k.page === c.id ? '' : `\n  Example, from another page: "${k.fix_wrote}" ${k.why_wrong}`))
  const file = n => join(p.grade, n)
  save(file('grader.md'), fill('grader.md', { T1: file('T1.txt'), T2: file('T2.txt'), CHECKS: checks.join('\n'), PART1: file('part1.json'), PART2: file('part2.json'), GIVEN: file('given.json'), TODAY: today() }))
  save(join(p.outputs, 'page.txt'), after)
  console.log(`grader  ${file('grader.md')}`)
}

function score(c, out) {
  const p = places(c.id, out), key = read(p.key)
  const one = read(join(p.grade, 'part1.json')), two = read(join(p.grade, 'part2.json'))
  const names = read(join(HERE, '../never.json')).checks.map(k => k.name)
  const bad = one.findings.filter(f => !RANK[f.severity] || !Array.isArray(f.in) || !f.in.length || f.in.some(t => t !== 'T1' && t !== 'T2')).map(f => f.fid)
  const holes = [...c.faults.filter(f => !two.given.some(g => g.key === f.key)).map(f => f.key), ...names.filter(n => !one.checks?.[n]), ...bad]
  if (holes.length) die(`the grader left out or misspelled: ${holes.join(', ')}`)

  const state = f => { const g = two.given.find(x => x.key === f.key); return { key: f.key, before: g[key.before], after: g[key.after], note: g.note ?? '' } }
  const given = c.faults.filter(f => f.must_be_gone).map(f => ({ ...state(f), pass: state(f).after === 'absent' }))
  const heavy = one.findings.filter(f => RANK[f.severity] >= 2)
  const fresh = heavy.filter(f => f.in.includes(key.after) && !f.in.includes(key.before))
  const validate = spawnSync(process.execPath, ['scripts/kb.mjs', 'validate', c.id], { cwd: p.tree, encoding: 'utf8' })
  const page = spawnSync('python3', [SCRIPT, 'check', c.id], { cwd: p.tree, encoding: 'utf8' })
  const quotes = judge(c, readPage(c, { dir: p.tree }))
  const passed = given.every(g => g.pass) && !fresh.length && validate.status === 0 && page.status === 0
  const result = {
    ...read(join(p.work, 'run.json')), passed,
    given: { gone: given.filter(g => g.pass).length, of: given.length, faults: given },
    // The grader did not see the fault in the old text either: read the entry before you trust its "gone".
    not_seen_before: given.filter(g => g.before === 'absent').map(g => g.key),
    other_given: c.faults.filter(f => !f.must_be_gone).map(state),
    new_faults: fresh,
    named_checks: Object.fromEntries(names.map(n => [n, fresh.filter(f => f.check === n).map(f => f.fid)])),
    old_faults_left: heavy.filter(f => f.in.includes(key.after) && f.in.includes(key.before)),
    validate: validate.status === 0, page_check: page.status === 0, quotes: line(c, quotes),
  }
  const expect = (t, ok, evidence) => ({ text: t, passed: ok, evidence })
  const tail = r => (r.stdout + r.stderr).trim().split('\n').filter(l => /FINDING|no finding|OK|ERROR|error/.test(l)).join(' | ').slice(0, 600)
  const expectations = [
    ...given.map(g => expect(goal(c.faults.find(f => f.key === g.key)), g.pass, `${g.after} after the fix: ${g.note}`)),
    expect(NEW, !fresh.length, fresh.map(f => `${f.severity} ${f.element}: ${f.problem}`).join(' | ') || 'none found'),
    expect(GREEN[0], result.validate, tail(validate)), expect(GREEN[1], result.page_check, tail(page)),
  ]
  const n = expectations.filter(e => e.passed).length
  save(join(p.run, 'result.json'), result)
  save(join(p.run, 'with_skill/grading.json'), { expectations, summary: { passed: n, failed: expectations.length - n, total: expectations.length, pass_rate: Number((n / expectations.length).toFixed(2)) } })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${c.id}: ${result.given.gone} of ${result.given.of} given faults gone, ${fresh.length} new at MEDIUM or above, ` +
    `validate ${result.validate ? 'clean' : 'red'}, page check ${result.page_check ? 'clean' : 'red'}, old faults left: ${result.old_faults_left.length}`)
  for (const g of given.filter(x => !x.pass)) console.log(`  ${g.key} ${g.after}: ${g.note}`)
  for (const f of fresh) console.log(`  new ${f.severity} ${f.check || '-'} ${f.element}: ${f.problem}`)
  if (result.not_seen_before.length) console.log(`  the grader did not see these in the old text either: ${result.not_seen_before.join(', ')}`)
  console.log(join(p.run, 'result.json'))
  return passed ? 0 : 1
}

const [cmd, ...rest] = process.argv.slice(2)
const flags = rest.filter(a => a.startsWith('--')), [first, second] = rest.filter(a => !a.startsWith('--'))
if (cmd === 'triggers' && first && !flags.length) {
  const out = resolve(first), tree = join(out, 'triggers-tree')
  if (inside(out)) die('<out> must be a folder outside this checkout, or the real skill loads there too')
  makeTree('HEAD', tree)
  console.log(tree)
} else if (['prepare', 'blind', 'score'].includes(cmd) && second && flags.every(f => cmd === 'prepare' && f === '--no-examples')) {
  const c = loadCases().find(x => x.id === first) ?? die(`no case ${first}`)
  const out = resolve(second)
  if (cmd === 'prepare') prepare(c, out, !flags.length)
  else if (cmd === 'blind') blind(c, out)
  else process.exitCode = score(c, out)
} else die('usage: case.mjs prepare|blind|score <id> <out>, or case.mjs triggers <out>')
