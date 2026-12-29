export const meta = {
  name: 'kb-examples-batch',
  description: 'Author the examples and usecases blocks for a batch of KB pages: kb-author drafts, one persona reviews, kb-author fixes, per page',
  whenToUse: 'An unattended run that adds the examples and usecases blocks to an id list, only when the owner asks for it by name. The mass run (about 440 non-theme pages, in waves per band, one pull request each) is the owner\'s call, never a default. The caller resolves the ids first with kb.mjs ls --kind <kind> --json, leaves themes out, and runs make gen, make validate, the commits and the pull request after.',
  phases: [
    { title: 'Draft', detail: 'one kb-author per page writes both blocks from the page\'s own blocks' },
    { title: 'Review', detail: 'one kb-persona-reviewer per page checks the two blocks against the page' },
    { title: 'Fix', detail: 'one kb-author per page applies the findings and re-writes both blocks' },
  ],
}

/* args: {
 *   ids:          ["circuit-breaker", "bulkhead", …]     required, no themes
 *   label:        "resilience-patterns"                  the band, kind or name for the branch and the pull request
 *   reviewer:     "practitioner" | "sceptic"             optional, default practitioner
 *   maxFindings:  6                                      optional cap per page
 *   model:        "claude-sonnet-5-5"                    optional, the model every author and reviewer runs on; default inherits the session's
 *   redraft:      true | false                           optional, default true; false keeps the blocks a page already has and runs only the review and the fix (the sceptic pass)
 * }
 * Returns { label, reviewer, pages: [{ id, kind, written, sources, leftOut, findings, applied, skipped, validate, filesTouched }] } —
 * the orchestrator runs make gen and make validate once, stages the files named, and opens the pull request. */

const a = args ?? {}
if (!Array.isArray(a.ids) || a.ids.length === 0) {
  throw new Error('kb-examples-batch needs args.ids, a non-empty list of page ids (themes excluded)')
}

const REVIEWERS = ['practitioner', 'sceptic']
const reviewer = REVIEWERS.includes(a.reviewer) ? a.reviewer : 'practitioner'
const maxFindings = Number.isInteger(a.maxFindings) && a.maxFindings > 0 ? a.maxFindings : 6
const model = typeof a.model === 'string' && a.model.trim() ? a.model.trim() : undefined
const withModel = (opts) => (model ? { ...opts, model } : opts)
const redraft = a.redraft !== false
// With redraft false the page keeps its blocks: the reviewer reads them through kb.mjs, so the draft report only says they exist.
const existing = (id) => ({ id, kind: 'unknown', written: { good: 1, bad: 1, usecases: 1 }, sources: ['the blocks the page already carries'], leftOut: [], validate: 'not run', filesTouched: [] })

const PREAMBLE = `Work from the repo root. Read the page only through \`node scripts/kb.mjs\`. Never open a docs/**.md file or a site/*.html file to read. Pass the writers their JSON inline, or write it to a private directory you create with \`mktemp -d\`; never write a file under the shared session scratchpad or any fixed path, because other agents write the same names at the same time and a page would receive another page's items. After each writer runs, dump the block back (\`get <id> --block examples --json\`) and check that every item is about this page before you go on. Read .claude/rules/tone.md for the register before writing a word. Return the contract shape with no preamble and no narration: your output is consumed by an orchestrator, not read by a human.`

const SHAPE = `Shape. Examples: a Good list and a Bad list, 2 to 4 items each, each item {lead, note} of at most 80 words counting the lead; a Good item may carry one sketch {lang, code} of at most 15 lines in a sketch language, never mermaid. Use cases: 3 to 6 items {lead, note} of at most 60 words counting the lead, nothing nested. A note may link a page as [term](path.md). Good examples show the idea used well in a situation; bad examples show it misapplied, and why it fails; use cases are situations the idea fits, not restatements of the Good list.`

const WRITERS = `Writers, each replacing its whole block:
node scripts/kb.mjs examples <id> --good '<json list>' --bad '<json list>'
node scripts/kb.mjs usecases <id> --items '<json list>'`

const KINDS = ['pattern', 'hazard', 'principle', 'design', 'capability', 'comparison']

const DRAFT_SCHEMA = {
  type: 'object',
  required: ['id', 'kind', 'written', 'sources', 'leftOut', 'validate', 'filesTouched'],
  properties: {
    id: { type: 'string' },
    kind: { type: 'string', enum: [...KINDS, 'theme'] },
    written: {
      type: 'object', required: ['good', 'bad', 'usecases'],
      properties: {
        good: { type: 'integer', description: 'items written in the Good list' },
        bad: { type: 'integer', description: 'items written in the Bad list' },
        usecases: { type: 'integer', description: 'items written in the use cases' },
      },
    },
    sources: {
      type: 'array',
      description: 'one line per item: its anchor (examples-good-1, usecases-item-2, …) and the block it was drawn from, or "generic"',
      items: { type: 'string' },
    },
    leftOut: { type: 'array', items: { type: 'string' }, description: 'ideas dropped because the page\'s blocks do not support them, each with the reason' },
    validate: { type: 'string', description: 'the output of node scripts/kb.mjs validate <id>, verbatim' },
    filesTouched: { type: 'array', items: { type: 'string' } },
  },
}

const ANCHOR = /^(examples-good-\d+|examples-bad-\d+|usecases-item-\d+)$/

const REVIEW_SCHEMA = {
  type: 'object',
  required: ['role', 'blocksRead', 'findings'],
  properties: {
    role: { type: 'string' },
    blocksRead: { type: 'array', items: { type: 'string' } },
    findings: {
      type: 'array', maxItems: maxFindings,
      items: {
        type: 'object', required: ['anchor', 'problem', 'replacement', 'rule', 'confidence'],
        properties: {
          anchor: { type: 'string', description: 'examples-good-N, examples-bad-N or usecases-item-N' },
          problem: { type: 'string' },
          replacement: { type: 'string', description: 'the full replacement for the item: its lead and its note, within the word bound; "drop" only for a claim shown false' },
          rule: { type: 'string', description: 'the tone.md rule id, page-rules id or the page block the item contradicts' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
    noneFound: { type: 'array', items: { type: 'string' }, description: 'items that hold for this reader' },
  },
}

const FIX_SCHEMA = {
  type: 'object',
  required: ['id', 'applied', 'skipped', 'validate', 'filesTouched'],
  properties: {
    id: { type: 'string' },
    applied: { type: 'array', items: { type: 'string' }, description: 'one line per finding applied, by its anchor' },
    skipped: {
      type: 'array',
      items: {
        type: 'object', required: ['anchor', 'reason'],
        properties: { anchor: { type: 'string' }, reason: { type: 'string' } },
      },
    },
    validate: { type: 'string', description: 'the output of node scripts/kb.mjs validate <id>, verbatim' },
    filesTouched: { type: 'array', items: { type: 'string' } },
  },
}

const draft = (id) => agent(`${PREAMBLE}

Write the examples and use cases blocks of one page, ${id}, and nothing else.

Read only these, and nothing else of the page:
node scripts/kb.mjs get ${id} --block description
node scripts/kb.mjs get ${id} --block explain
node scripts/kb.mjs get ${id} --block usage
node scripts/kb.mjs get ${id} --block tradeoffs
node scripts/kb.mjs get ${id} --block wild
node scripts/kb.mjs get ${id} --block variations
node scripts/kb.mjs related ${id}
A block the page does not have prints nothing; carry on. The first read's header prints the kind. If it is a theme, write nothing and return written 0, 0, 0.

${SHAPE}

No fabrication: every situation, number, product and incident comes from those blocks or is generic ("a checkout service", "a nightly job"). Name no product, version, metric or company the blocks do not name. Link a note to another page only with a path \`related\` printed. Tone per .claude/rules/tone.md: second person where it advises, active voice, one concept per sentence, every claim with its consequence, bold never italic, no hedging stack, no marketing adjective. If the blocks support fewer than the minimum items honestly, write the blocks that pass and list the rest in leftOut; never pad.

${WRITERS}
Both lists in --good and --bad are required together. A writer that exits non-zero names the rule; fix the items and run it again. Do not run make gen. Finish with \`node scripts/kb.mjs validate ${id}\`, report its output verbatim, and list every file you changed.`,
  withModel({ label: `${id}:draft`, phase: 'Draft', agentType: 'kb-author', schema: DRAFT_SCHEMA }))

const review = (d, id) => agent(`${PREAMBLE}

Review the examples and use cases of one page as one reader.

Page: ${id}
Role: ${reviewer}; read that section of .claude/skills/kb-improve/references/personas.md first and follow only it.
Read in this order: \`kb.mjs get ${id} --block examples\`, \`--block usecases\`, then \`--block usage\`, \`--block tradeoffs\`, \`--block explain\`.

Ask of each item: does it come from the page's own blocks or stay generic; does a Good item show the idea used well and a Bad item show why it fails; does a use case name a situation rather than restate the idea; is the lead a short label; does the tone hold (.claude/rules/tone.md).

Anchors are examples-good-N, examples-bad-N and usecases-item-N, as kb.mjs prints them. Return at most ${maxFindings} findings, most severe first, each with the full replacement text for that item (lead and note, inside the word bound). Propose no new product, number or incident the page's blocks do not carry, no reorder, and no deletion except of a claim you can show false. An empty findings list with the items that hold is a valid answer.

Draft report, for context:
${JSON.stringify({ written: d.written, sources: d.sources, leftOut: d.leftOut }, null, 1)}`,
  withModel({ label: `${id}:review`, phase: 'Review', agentType: 'kb-persona-reviewer', schema: REVIEW_SCHEMA }))

const fix = (r, id) => agent(`${PREAMBLE}

Apply these review findings to the examples and use cases of one page, ${id}, and nothing else.

First dump the current blocks:
node scripts/kb.mjs get ${id} --block examples --json
node scripts/kb.mjs get ${id} --block usecases --json

Findings:
${JSON.stringify(r.findings, null, 1)}

${SHAPE}

Replace each anchored item in place with the finding's replacement; an item keeps its position and an unanchored item is handed back unchanged, sketch included. Add no name or number the page's blocks do not carry; skip a finding you cannot apply within the bounds and say why. Then re-run the writer for each block you changed with the WHOLE list, not the changed items:
${WRITERS}
Do not run make gen. Finish with \`node scripts/kb.mjs validate ${id}\`, report its output verbatim, and list every file you changed.`,
  withModel({ label: `${id}:fix`, phase: 'Fix', agentType: 'kb-author', schema: FIX_SCHEMA }))

const wrote = (d) => d && ((d.written?.good ?? 0) + (d.written?.bad ?? 0) + (d.written?.usecases ?? 0)) > 0

const pages = await pipeline(
  a.ids,
  async (id) => {
    const d = redraft ? await draft(id) : existing(id)
    if (!d) log(`WARNING: ${id}: the draft returned nothing`)
    else if (!wrote(d)) log(`${id}: nothing written (${d.kind}) — review and fix skipped`)
    return { id, d }
  },
  async ({ id, d }) => {
    if (!wrote(d)) return { id, d, r: null }
    const r = await review(d, id)
    if (!r) log(`WARNING: ${id}: the reviewer returned nothing — the draft stands`)
    const findings = (r?.findings ?? []).filter((f) => ANCHOR.test(f.anchor)).slice(0, maxFindings)
    return { id, d, r: r ? { ...r, findings } : null }
  },
  async ({ id, d, r }) => {
    const base = {
      id, kind: d?.kind ?? 'unknown', written: d?.written ?? { good: 0, bad: 0, usecases: 0 },
      sources: d?.sources ?? [], leftOut: d?.leftOut ?? [],
    }
    if (!wrote(d)) {
      return { ...base, findings: 0, applied: [], skipped: [], validate: d?.validate ?? 'not run', filesTouched: d?.filesTouched ?? [] }
    }
    if (!r?.findings?.length) {
      log(`${id}: ${r ? 'no findings' : 'no review'} — fix skipped, validate: ${d.validate}`)
      return { ...base, findings: 0, applied: [], skipped: [], validate: d.validate, filesTouched: d.filesTouched ?? [] }
    }
    const result = await fix(r, id)
    log(`${id}: ${r.findings.length} finding(s), ${result?.applied?.length ?? 0} applied — validate: ${result?.validate ?? 'no reply'}`)
    return {
      ...base,
      findings: r.findings.length,
      applied: result?.applied ?? [],
      skipped: result?.skipped ?? [],
      validate: result?.validate ?? 'no reply',
      filesTouched: [...new Set([...(d.filesTouched ?? []), ...(result?.filesTouched ?? [])])],
    }
  },
)

return { label: a.label ?? '', reviewer, pages: pages.filter(Boolean) }
