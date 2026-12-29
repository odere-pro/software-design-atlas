#!/usr/bin/env node
// Ported from ste_check.py, ste_prose.py and ste_rules.py of the house-rules plugin,
// https://github.com/odere-pro/agentic-dev-kit at commit 13aa3c5. Licence: MIT.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative, resolve, basename } from 'node:path'

export const RULES = {
  'sentence-length': 'SD-4.1',
  'modal-verb': 'SD-3.7',
  contraction: 'SD-4.3',
  'latin-abbreviation': 'SD-1.11',
  'undefined-abbreviation': 'SD-1.9',
}
export const DEFAULT_KINDS = ['sentence-length', 'contraction', 'latin-abbreviation', 'undefined-abbreviation']
export const DEFAULT_LIMIT = 35
export const STEP_LIMIT = 20
export const PROFILES = {
  kb: { limit: 25, kinds: Object.keys(RULES), advisory: ['modal-verb'] },
}

const INLINE_CODE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g
const LINK = /\[([^\]]*)\]\([^)]*\)/g
const SENTENCE_END = /(?<=[.!?])\s+(?=[A-Z"'(*])/
const LIST_SEPARATOR = /\s+·\s+/
const NUMBERED = /^\d+\.\s/
const MODAL = /\b(should|may|might|could|would|shall|need to)\b/gi
const CONTRACTION = /\b\w+(n['’]t|['’]ll|['’]re|['’]ve|['’]m|['’]d)\b|\b(it|that|there|here|what|let|who)['’]s\b/gi
const LATIN = /\b(e\.g|i\.e|etc|vs|cf|viz)\b\.?|\bet al\b\.?/gi
const ABBREVIATION = /\b[A-Z]{2,6}\b(?!\.\w|-\d)/g
const GEN_START = /^<!--\s*[\w-]+:start\s*-->/
const GEN_END = /^<!--\s*[\w-]+:end\s*-->/

const KIT_KNOWN = ['AGENTS', 'AI', 'API', 'CLAUDE', 'CI', 'CD', 'CLI', 'CPU', 'CSS', 'CSV', 'DNS', 'FIXME', 'HEAD',
  'HACK', 'HTML', 'HTTP', 'HTTPS', 'ID', 'IDE', 'IP', 'JSON', 'NOTE', 'OS', 'PDF', 'PR', 'RAM', 'README', 'REST',
  'SHA', 'SDK', 'SKILL', 'SQL', 'SSH', 'TLS', 'TODO', 'UI', 'URL', 'UTC', 'UUID', 'XML', 'XXX', 'YAML']

export function proseBlocks(text) {
  const blocks = []
  let inFence = false, inFront = false, inGen = false, current = [], start = 0, step = false
  const flush = () => { if (current.length) { blocks.push({ line: start, text: current.join(' '), step }); current = [] } }
  text.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1
    const line = raw.trim()
    if (n === 1 && line === '---') { inFront = true; return }
    if (inFront) { inFront = line !== '---'; return }
    if (!inFence && GEN_START.test(line)) { flush(); inGen = true; return }
    if (inGen) { inGen = !GEN_END.test(line); return }
    if (line.startsWith('```') || line.startsWith('~~~')) { flush(); inFence = !inFence; return }
    const skip = inFence || !line || /^(\||#|>|<!--|<)/.test(line) || line.startsWith('- [')
    const newItem = /^([-*]|\d+\.)\s/.test(line)
    if ((skip || newItem) && current.length) flush()
    if (skip) return
    if (!current.length) { start = n; step = NUMBERED.test(line) }
    current.push(line.replace(/^([-*]|\d+\.)\s+/, ''))
  })
  flush()
  return blocks
}

export const splitSentences = clean =>
  clean.split(LIST_SEPARATOR).flatMap(item => item.split(SENTENCE_END)).filter(p => p.trim())

const plain = text => text.replace(INLINE_CODE, 'x').replace(LINK, '$1').replaceAll('**', '')

export function scan(text, { limit = DEFAULT_LIMIT, kinds = DEFAULT_KINDS, known = new Set(KIT_KNOWN) } = {}) {
  const want = new Set(kinds)
  const seen = new Set()
  const out = []
  let sentences = 0
  for (const { line, text: block, step } of proseBlocks(text)) {
    const clean = plain(block)
    const max = step ? Math.min(limit, STEP_LIMIT) : limit
    for (const s of splitSentences(clean)) {
      sentences++
      const words = s.split(/\s+/).filter(Boolean).length
      if (words > max) out.push({ line, kind: 'sentence-length', detail: `${words} words (max ${max}): ${s.slice(0, 60)}...` })
    }
    for (const [kind, re, advice] of [
      ['modal-verb', MODAL, "use 'must', 'can' or 'will', or keep one hedge (tone.md TONE-008)"],
      ['contraction', CONTRACTION, 'write the full words'],
      ['latin-abbreviation', LATIN, 'write the English words'],
    ]) for (const m of clean.matchAll(re)) out.push({ line, kind, detail: `'${m[0].trim()}': ${advice}` })
    for (const m of clean.matchAll(ABBREVIATION)) {
      const token = m[0]
      if (seen.has(token) || known.has(token)) continue
      seen.add(token)
      const before = clean.slice(0, m.index), after = clean.slice(m.index + token.length)
      const defined = (before.endsWith('(') && after.startsWith(')')) || after.startsWith(' (')
      if (!defined) out.push({ line, kind: 'undefined-abbreviation', detail: `'${token}': write the full term, then '(${token})'` })
    }
  }
  return { sentences, findings: out.filter(f => want.has(f.kind)).sort((a, b) => a.line - b.line).map(f => ({ ...f, rule: RULES[f.kind] })) }
}

function readData(root, file) {
  try { return JSON.parse(readFileSync(join(root, file), 'utf8')) } catch { return {} }
}

export function knownAbbreviations(root) {
  const known = new Set(KIT_KNOWN)
  const caps = s => { for (const m of String(s).matchAll(ABBREVIATION)) known.add(m[0]) }
  const products = readData(root, 'docs/data/products.json')
  for (const [provider, names] of Object.entries(products.products || {})) { known.add(provider.toUpperCase()); for (const n of Object.keys(names)) caps(n) }
  const glossary = readData(root, 'docs/data/glossary.json')
  for (const t of glossary.terms || []) { caps(t.term); for (const a of t.aliases || []) caps(a) }
  return known
}

function pagesById(root) {
  const map = new Map()
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (name.endsWith('.md')) map.set(basename(name, '.md'), p)
    }
  }
  walk(join(root, 'docs'))
  return map
}

function resolveTarget(arg, root, ids) {
  const asPath = resolve(root, arg)
  if (arg.endsWith('.md') && existsSync(asPath)) return asPath
  const hit = ids().get(arg)
  if (!hit) throw new Error(`no page or file named ${arg}`)
  return hit
}

function atRev(root, rev, path) {
  try { return execFileSync('git', ['show', `${rev}:${relative(root, path)}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) }
  catch { return null }
}

const count = findings => findings.reduce((acc, f) => ({ ...acc, [f.kind]: (acc[f.kind] || 0) + 1 }), {})

function main(argv) {
  const opts = { limit: null, kinds: null, base: null, json: false, summary: false }
  let profile = null
  const targets = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--profile') {
      const v = argv[++i]
      if (!Object.hasOwn(PROFILES, v)) return misuse(`unknown profile ${v}; profiles: ${Object.keys(PROFILES).join(', ')}`)
      profile = PROFILES[v]
    }
    else if (a === '--limit') opts.limit = Number(argv[++i])
    else if (a === '--kinds') { const v = argv[++i]; opts.kinds = v === 'all' ? Object.keys(RULES) : v.split(',') }
    else if (a === '--base') opts.base = argv[++i]
    else if (a === '--json') opts.json = true
    else if (a === '--summary') opts.summary = true
    else if (a.startsWith('--')) return misuse(`unknown option ${a}`)
    else targets.push(a)
  }
  opts.limit ??= profile?.limit ?? DEFAULT_LIMIT
  opts.kinds ??= profile?.kinds ?? DEFAULT_KINDS
  if (!targets.length) return misuse('give one or more page ids or .md paths')
  if (!Number.isInteger(opts.limit) || opts.limit < 5) return misuse('--limit takes a whole number of words, 5 or more')
  const bad = opts.kinds.filter(k => !RULES[k])
  if (bad.length) return misuse(`unknown kind ${bad.join(', ')}; kinds: ${Object.keys(RULES).join(', ')}`)

  const root = process.cwd()
  let idMap = null
  const ids = () => (idMap ||= pagesById(root))
  const known = knownAbbreviations(root)
  const failing = findings => findings.filter(f => !profile?.advisory.includes(f.kind))
  const rows = []
  for (const t of targets) {
    let path
    try { path = resolveTarget(t, root, ids) } catch (e) { return misuse(e.message) }
    const now = scan(readFileSync(path, 'utf8'), { ...opts, known })
    const row = { id: basename(path, '.md'), path: relative(root, path), sentences: now.sentences, counts: count(now.findings), findings: now.findings }
    if (profile) Object.assign(row, { pass: !failing(now.findings).length, modals: count(now.findings)['modal-verb'] || 0 })
    if (opts.base) {
      const old = atRev(root, opts.base, path)
      const was = old == null ? null : scan(old, { ...opts, known })
      row.base = was && { rev: opts.base, sentences: was.sentences, counts: count(was.findings), total: was.findings.length }
    }
    rows.push(row)
  }

  if (opts.json) console.log(JSON.stringify(rows.map(r => opts.summary ? { ...r, findings: undefined } : r), null, 2))
  else for (const r of rows) {
    if (!opts.summary) for (const f of r.findings) console.log(`${r.path}:${f.line}: ${f.rule} ${f.kind} ${f.detail}`)
    const before = r.base ? `${r.base.total} → ` : ''
    const verdict = profile ? `: ${r.pass ? 'pass' : 'fail'}, ${r.modals} modal (advisory)` : ''
    console.log(`${r.id}: ${before}${r.findings.length} findings ${JSON.stringify(r.counts)} in ${r.sentences} sentences (limit ${opts.limit})${verdict}`)
  }
  return rows.some(r => failing(r.findings).length) ? 1 : 0
}

function misuse(msg) {
  console.error(`kb-ste: ${msg}`)
  return 2
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2))
