#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const EVALS = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(EVALS, '../../../..')
export const loadCases = () => JSON.parse(readFileSync(join(EVALS, 'cases.json'), 'utf8')).cases

export const norm = s => s
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\s*\{#[^}]*\}/g, '')
  .replace(/[*`]/g, '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/^\s*(?:[-+>]|\d+\.)\s+/gm, '')
  .replace(/\s+/g, ' ').trim().toLowerCase()

export function pageText(id, md, relations) {
  const own = md.replace(/<!-- relationships:start -->[\s\S]*?<!-- relationships:end -->/, relations ? ' ' : '$&')
  const notes = (relations?.relations ?? []).flatMap(r => [r.a === id && r.note_a, r.b === id && r.note_b]).filter(Boolean)
  return [own, ...notes].map(norm).join('\n')
}

const show = (rev, path) => execFileSync('git', ['show', `${rev}:${path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] })

export function readPage(c, { dir = ROOT, before = false } = {}) {
  const page = `docs/hazards/${c.id}.md`, rel = 'docs/data/relations.json'
  if (before) return pageText(c.id, show(c.before, page), JSON.parse(show(c.before, rel)))
  if (existsSync(join(dir, page))) {
    const r = join(dir, rel)
    return pageText(c.id, readFileSync(join(dir, page), 'utf8'), existsSync(r) ? JSON.parse(readFileSync(r, 'utf8')) : null)
  }
  return pageText(c.id, readFileSync(join(dir, `${c.id}.md`), 'utf8'), null)
}

export function judge(c, text, { ownPages = false } = {}) {
  const must = c.faults.filter(f => f.must_be_gone)
  const on = must.filter(f => text.includes(norm(f.quote)))
  return {
    total: must.length,
    back: on.filter(f => !f.quote_may_stay),
    stays: on.filter(f => f.quote_may_stay),
    lost: ownPages ? must.filter(f => f.repair_on_page && !text.includes(norm(f.repair_on_page))) : [],
  }
}

export function line(c, r) {
  const short = s => (s.length > 70 ? `${s.slice(0, 67)}...` : s)
  const bad = r.back.length + r.lost.length
  return `${bad ? 'RED  ' : 'ok   '}${c.id.padEnd(20)} ${(c.set ?? '').padEnd(9)} ${r.total - r.back.length - r.stays.length} of ${r.total} quotes gone` +
    (r.stays.length ? `; stays on purpose: ${r.stays.map(f => f.key).join(', ')}` : '') +
    (r.back.length ? `; BACK: ${r.back.map(f => `${f.key} "${short(f.quote)}"`).join(' | ')}` : '') +
    (r.lost.length ? `; REPAIR LOST: ${r.lost.map(f => `${f.key} "${short(f.repair_on_page)}"`).join(' | ')}` : '')
}

function main(argv) {
  const at = argv.indexOf('--dir')
  const dir = at === -1 ? ROOT : argv[at + 1] && resolve(argv[at + 1])
  const ids = argv.filter((a, i) => !a.startsWith('--') && (at === -1 || i !== at + 1))
  const flags = argv.filter(a => a.startsWith('--') && a !== '--dir' && a !== '--before')
  const all = loadCases(), unknown = ids.filter(i => !all.some(c => c.id === i))
  if (!dir || flags.length || unknown.length) {
    console.error(`check.mjs: ${unknown.length ? `no case ${unknown.join(', ')}` : 'usage: check.mjs [<id> …] [--dir <folder>] [--before]'}`)
    return 2
  }
  const before = argv.includes('--before')
  let code = 0
  for (const c of all.filter(x => !ids.length || ids.includes(x.id))) {
    try {
      const r = judge(c, readPage(c, { dir, before }), { ownPages: !before && at === -1 })
      console.log(line(c, r))
      if (r.back.length || r.lost.length) code = Math.max(code, 1)
    } catch (e) {
      console.log(`MISS ${c.id}: ${String(e.message).split('\n')[0]}`)
      code = 2
    }
  }
  return code
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
