#!/usr/bin/env node

import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { argv, exit } from 'node:process'

const SCAFFOLD_MARK = '<!-- kb-harvest:scaffold -->'
const MIN_BODY_CHARS = 200

const SECTIONS = ['Intent', 'Mechanism', 'Variants', 'Tradeoffs', 'Applicability', 'Diagrams', 'Evidence', 'Related', 'Sources']
const CORE_SECTIONS = ['Intent', 'Mechanism', 'Tradeoffs', 'Applicability', 'Sources']
const BRAND_OK_SECTIONS = ['Evidence', 'Sources']

const HERE = dirname(fileURLToPath(import.meta.url))

function die(msg) {
  console.error(`harvest.mjs: ${msg}`)
  exit(1)
}

function findRepoRoot(start) {
  let dir = start
  for (let i = 0; i < 12; i++) {
    if (existsSync(join(dir, 'scripts', 'kb.mjs'))) return dir
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  die(`could not locate repo root walking up from ${start} (need scripts/kb.mjs)`)
}

const USAGE = `Usage:
  node harvest.mjs            --ledger <l.json> [--root <dir>] [--captured-at <ISO>] [--force]
  node harvest.mjs --status   --ledger <l.json> [--root <dir>] [--json]
  node harvest.mjs --validate --ledger <l.json> [--root <dir>] [--json]

Scaffold (default): create <root>/captures/<source-id>/<slug>/<slug>.{capture.json,md} for every
ledger candidate with curated:true and triage:"NEW". Filled files are preserved (unless --force).

--status: done (capture filled) vs pending (missing / still a scaffold). Exit 0 done, 2 pending.
--validate: quality gate — every filled capture must carry all sections, cite its source, hold
non-trivial content, balance its mermaid fences, and keep brand terms out of the body sections
(the brand-leak lint reads brandTerms from sources/*.json). Exit 0 pass / 2 pending / 3 issues.

--root defaults to <repo>/tmp/kb-harvest.`

function parseArgs(args) {
  const out = { ledger: null, root: null, capturedAt: null, force: false, status: false, validate: false, json: false }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--ledger') out.ledger = args[++i]
    else if (a === '--root') out.root = args[++i]
    else if (a === '--captured-at') out.capturedAt = args[++i]
    else if (a === '--force') out.force = true
    else if (a === '--status') out.status = true
    else if (a === '--validate') out.validate = true
    else if (a === '--json') out.json = true
    else if (a === '-h' || a === '--help') out.help = true
    else die(`unknown argument: ${a}`)
  }
  return out
}

function validateLedger(l) {
  if (!l || typeof l !== 'object') die('ledger is not an object')
  if (!Array.isArray(l.sources)) die('ledger.sources must be an array')
  l.sources.forEach((s, si) => {
    if (!s.id) die(`sources[${si}] needs an id`)
    if (!Array.isArray(s.candidates)) die(`sources[${si}].candidates must be an array`)
    s.candidates.forEach((c, ci) => {
      if (!c.slug) die(`sources[${si}].candidates[${ci}] needs a slug`)
      if (!c.url) die(`sources[${si}].candidates[${ci}] needs a url`)
    })
  })
}

function* eachCapture(l, root) {
  for (const source of l.sources) {
    for (const c of source.candidates) {
      if (!c.curated || c.triage !== 'NEW') continue
      const dir = join(root, 'captures', source.id, c.slug)
      yield {
        source,
        c,
        dir,
        jsonPath: join(dir, `${c.slug}.capture.json`),
        bodyPath: join(dir, `${c.slug}.md`),
        ref: `${source.id}/${c.slug}`,
      }
    }
  }
}

function isScaffold(path) {
  if (!existsSync(path)) return true
  return readFileSync(path, 'utf8').includes(SCAFFOLD_MARK)
}

function buildCaptureJson(source, c, capturedAt) {
  return {
    slug: c.slug,
    title: c.title ?? c.slug,
    sourceId: source.id,
    sourceUrls: [c.url],
    hop: typeof c.hop === 'number' ? c.hop : 0,
    capturedAt,
    triage: 'NEW',
    evidence: [],
    diagrams: [],
  }
}

function buildScaffold(source, c) {
  const L = []
  L.push(SCAFFOLD_MARK)
  L.push(`# ${c.title ?? c.slug} — raw capture`)
  L.push('')
  L.push(`> Source: ${c.url}`)
  L.push(`> Source id: ${source.id} · Hop: ${typeof c.hop === 'number' ? c.hop : 0} · Triage: NEW`)
  L.push('>')
  L.push('> RAW, VENDOR-AGNOSTIC capture to hand to kb-intake. Facts, not the source’s prose —')
  L.push('> no 8-word run of source text survives. Product/brand names live ONLY under Evidence')
  L.push('> and Sources; body sections speak capability language. Every diagram is re-drawn as')
  L.push('> mermaid, never copied. Delete this marker once filled (protects re-runs).')
  L.push('')
  for (const h of SECTIONS) {
    L.push(`## ${h}`)
    L.push('')
    if (h === 'Sources') L.push(`- ${c.url}`)
    L.push('')
  }
  return L.join('\n')
}

function runScaffold(l, root, capturedAt, force) {
  const s = { candidates: 0, jsonWritten: 0, scaffolded: 0, preserved: 0 }
  for (const { source, c, dir, jsonPath, bodyPath } of eachCapture(l, root)) {
    s.candidates++
    mkdirSync(dir, { recursive: true })
    if (force || !existsSync(jsonPath)) {
      writeFileSync(jsonPath, JSON.stringify(buildCaptureJson(source, c, capturedAt ?? l.capturedAt ?? 'unknown'), null, 2) + '\n')
      s.jsonWritten++
    }
    if (force || isScaffold(bodyPath)) {
      writeFileSync(bodyPath, buildScaffold(source, c) + '\n')
      s.scaffolded++
    } else {
      s.preserved++
    }
  }
  console.log(
    `harvest.mjs: ${s.candidates} curated NEW candidates → ${s.jsonWritten} capture.json written, ` +
      `${s.scaffolded} stubs scaffolded, ${s.preserved} filled captures preserved.`,
  )
  console.log(`Root: ${root}`)
}

function runStatus(l, root, asJson) {
  const done = []
  const pending = []
  for (const { c, bodyPath, ref } of eachCapture(l, root)) {
    if (existsSync(bodyPath) && !isScaffold(bodyPath)) done.push(ref)
    else pending.push({ ref, title: c.title ?? c.slug, url: c.url })
  }
  const total = done.length + pending.length
  if (asJson) {
    console.log(JSON.stringify({ total, done: done.length, pending: pending.length, pendingCandidates: pending }, null, 2))
  } else {
    console.log(`status: ${done.length}/${total} done, ${pending.length} pending.`)
    if (pending.length) for (const p of pending) console.log(`  - ${p.ref}  (${p.url})`)
    else console.log('All captures filled. Loop can stop.')
  }
  exit(pending.length === 0 ? 0 : 2)
}

function loadBrandTerms() {
  const dir = join(HERE, 'sources')
  const terms = new Set()
  if (!existsSync(dir)) return terms
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json') || f.startsWith('_')) continue
    try {
      const p = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      for (const t of p.brandTerms ?? []) terms.add(t)
    } catch {
      continue
    }
  }
  return terms
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function splitSections(body) {
  const map = new Map()
  let current = null
  const buf = []
  const flush = () => {
    if (current !== null) map.set(current, buf.join('\n'))
    buf.length = 0
  }
  for (const line of body.split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/)
    if (m) {
      flush()
      current = m[1]
    } else if (current !== null) {
      buf.push(line)
    }
  }
  flush()
  return map
}

function runValidate(l, root, asJson) {
  const brandTerms = [...loadBrandTerms()].map((t) => ({ term: t, re: new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i') }))
  const results = []
  for (const { c, jsonPath, bodyPath, ref } of eachCapture(l, root)) {
    const issues = []

    if (!existsSync(bodyPath)) {
      results.push({ ref, state: 'pending', issues: ['missing capture file'] })
      continue
    }
    const body = readFileSync(bodyPath, 'utf8')
    if (body.includes(SCAFFOLD_MARK)) {
      results.push({ ref, state: 'pending', issues: ['still a scaffold (not captured yet)'] })
      continue
    }

    if (!existsSync(jsonPath)) {
      issues.push('missing capture.json')
    } else {
      try {
        const cap = JSON.parse(readFileSync(jsonPath, 'utf8'))
        for (const k of ['slug', 'title', 'sourceId', 'sourceUrls', 'hop', 'capturedAt', 'triage', 'evidence', 'diagrams']) {
          if (!(k in cap)) issues.push(`capture.json missing key "${k}"`)
        }
        if (cap.slug && cap.slug !== c.slug) issues.push(`capture.json slug "${cap.slug}" ≠ ledger slug "${c.slug}"`)
        if (Array.isArray(cap.evidence)) {
          cap.evidence.forEach((e, i) => {
            if (!e || !e.id || !e.name) issues.push(`evidence[${i}] needs id and name`)
          })
        }
      } catch (e) {
        issues.push(`capture.json unparsable: ${e.message}`)
      }
    }

    if (!body.includes('> Source:') && !body.includes(c.url)) issues.push('no source citation')

    const sections = splitSections(body)
    for (const h of SECTIONS) {
      if (!sections.has(h)) issues.push(`missing section "## ${h}"`)
      else if (CORE_SECTIONS.includes(h) && !sections.get(h).trim()) issues.push(`empty core section "## ${h}"`)
    }

    const fences = body.split('\n').filter((ln) => ln.trimStart().startsWith('```')).length
    if (fences % 2 !== 0) issues.push(`unbalanced code fences (${fences} fence lines)`)

    const bodyLen = body
      .split('\n')
      .filter((ln) => !ln.startsWith('>') && !ln.startsWith('<!--') && ln.trim())
      .join('\n').length
    if (bodyLen < MIN_BODY_CHARS) issues.push(`content too thin (${bodyLen} chars)`)

    for (const [name, text] of sections) {
      if (BRAND_OK_SECTIONS.includes(name)) continue
      for (const { term, re } of brandTerms) {
        if (re.test(text)) issues.push(`brand leak: "${term}" in "## ${name}" — move to Evidence, use capability language`)
      }
    }

    results.push({ ref, state: issues.length ? 'issues' : 'ok', issues })
  }

  const ok = results.filter((r) => r.state === 'ok')
  const pending = results.filter((r) => r.state === 'pending')
  const bad = results.filter((r) => r.state === 'issues')
  if (asJson) {
    console.log(JSON.stringify({ total: results.length, ok: ok.length, pending: pending.length, issues: bad, pendingCandidates: pending }, null, 2))
  } else {
    console.log(`validate: ${ok.length}/${results.length} ok, ${pending.length} pending, ${bad.length} with issues.`)
    for (const r of bad) console.log(`  ✗ ${r.ref}: ${r.issues.join('; ')}`)
    for (const r of pending) console.log(`  … ${r.ref}: ${r.issues.join('; ')}`)
    if (!bad.length && !pending.length) console.log('All captures pass. Gold out. ✓')
  }
  exit(bad.length ? 3 : pending.length ? 2 : 0)
}

function main() {
  const args = parseArgs(argv.slice(2))
  if (args.help) return console.log(USAGE)
  if (!args.ledger) die('missing --ledger')
  const root = args.root ?? join(findRepoRoot(HERE), 'tmp', 'kb-harvest')

  let l
  try {
    l = JSON.parse(readFileSync(args.ledger, 'utf8'))
  } catch (e) {
    die(`cannot read/parse ledger: ${e.message}`)
  }
  validateLedger(l)

  if (args.status) return runStatus(l, root, args.json)
  if (args.validate) return runValidate(l, root, args.json)
  return runScaffold(l, root, args.capturedAt, args.force)
}

main()
