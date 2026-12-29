#!/usr/bin/env node
// Mechanical English check for KB pages: long sentences, contractions, Latin abbreviations,
// undefined abbreviations and (opt-in) modal hedges, one line per finding with its page line.
//
// Ported from the Simplified Technical English (ASD-STE100) checker of the house-rules plugin
// of odere-pro/agentic-dev-kit at commit 13aa3c5 (MIT, plugins/house-rules/src/devkit_lints/
// ste_check.py, ste_prose.py, ste_rules.py). The regexes and the prose walk are the kit's;
// the Atlas changes are: a 35-word limit (rubric lane R, dimension L), no STE "do not use"
// vocabulary (it renames KB terms, e.g. consumer -> client), generated blocks skipped,
// product names and glossary terms counted as known abbreviations, ids resolved to pages,
// and a before/after mode against a git revision.
//
// Usage:
//   node .claude/skills/kb-ste/ste.mjs <id|path.md>... [--profile kb] [--limit 35]
//        [--kinds k1,k2|all] [--base <rev>] [--json] [--summary]
// Exit: 0 no finding, 1 findings, 2 misuse. Under a profile, its advisory kinds do not count.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative, resolve, basename } from 'node:path'

/** Each finding kind and the ASD-STE100 rule id the kit's checker cites for it. */
export const RULES = {
  'sentence-length': 'SD-4.1',
  'modal-verb': 'SD-3.7',
  contraction: 'SD-4.3',
  'latin-abbreviation': 'SD-1.11',
  'undefined-abbreviation': 'SD-1.9',
}
/** The kinds checked when --kinds is not given; modal-verb is left out because tone.md keeps one hedge. */
export const DEFAULT_KINDS = ['sentence-length', 'contraction', 'latin-abbreviation', 'undefined-abbreviation']
/** The sentence limit in words: the rubric's line for English (L). */
export const DEFAULT_LIMIT = 35
/** The limit inside a numbered step, where one action fits in fewer words. */
export const STEP_LIMIT = 20
/**
 * The named settings of --profile. Each replaces the default limit and kinds (an explicit --limit
 * or --kinds wins); its advisory kinds are printed but never fail a page. `kb` is the measure of
 * English on a KB page: modals are left to a person, because tone.md keeps one hedge.
 */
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

/** The prose blocks of a page: first line, text without list markers, and whether it is a numbered step. */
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

/** Splits a block at sentence ends and at the ` · ` list separator. */
export const splitSentences = clean =>
  clean.split(LIST_SEPARATOR).flatMap(item => item.split(SENTENCE_END)).filter(p => p.trim())

const plain = text => text.replace(INLINE_CODE, 'x').replace(LINK, '$1').replaceAll('**', '')

/** Every finding of the selected kinds in a page's text, by line, and its sentence count. */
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

/** Abbreviations the KB treats as names: product names, provider keys, glossary terms and aliases. */
export function knownAbbreviations(root) {
  const known = new Set(KIT_KNOWN)
  const caps = s => { for (const m of String(s).matchAll(ABBREVIATION)) known.add(m[0]) }
  try {
    const products = JSON.parse(readFileSync(join(root, 'docs/data/products.json'), 'utf8'))
    for (const [provider, names] of Object.entries(products.products || {})) { known.add(provider.toUpperCase()); for (const n of Object.keys(names)) caps(n) }
  } catch { /* no products file: kit list only */ }
  try {
    const glossary = JSON.parse(readFileSync(join(root, 'docs/data/glossary.json'), 'utf8'))
    for (const t of glossary.terms || []) { caps(t.term); for (const a of t.aliases || []) caps(a) }
  } catch { /* no glossary: kit list only */ }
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
