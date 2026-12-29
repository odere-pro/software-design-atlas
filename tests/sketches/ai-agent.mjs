/** Stand-ins for the model, the guard and the tools: a scripted model answers one reply per turn. */
const call = (name, args = {}) => ({ message: { role: 'assistant', name, args }, usage: { total: 10 }, toolCall: { id: 'c', name, args } })
const done = text => ({ message: { role: 'assistant', content: text }, usage: { total: 10 }, text })
const script = replies => { let i = 0; return { complete: async () => replies[Math.min(i++, replies.length - 1)] } }
const limits = { turns: 8, tokens: 1000, toolMs: 20 }
const pass = async () => null
const wait = ms => new Promise(go => setTimeout(go, ms))
const tool = (name, run) => ({ name, schema: {}, run })
const sketch = { has: 'async function runAgent(', get: ['runAgent'] }
const stubs = (...replies) => () => ({ model: script(replies), guard: async t => t.name !== 'forbidden' })
const observations = r => r.transcript.filter(m => m.role === 'tool').map(m => m.content)

const example = { has: 'return "budget exhausted";', get: ['fixBuild'] }
/** `builds` lists the exit code of each `make test`; when it is empty the build is red. `seen` is each transcript sent. */
const build = (...replies) => () => {
  const files = {}, seen = [], builds = []
  let i = 0
  return {
    files, seen, builds,
    model: { next: async t => { seen.push([...t]); return replies[Math.min(i++, replies.length - 1)] } },
    run: async () => ({ exitCode: builds.length ? builds.shift() : 1, output: 'red' }),
    runTool: async c => ({ exitCode: 0, output: `ran ${c}` }),
    save: async (name, text) => { files[name] = text; return name },
    summarise: () => 'short',
  }
}

export default [
  {
    ...sketch,
    proves: 'a tool that runs past its time limit is told to stop, and the model learns that it may still have taken effect',
    stubs: stubs(call('slow'), done('ok')),
    async run({ runAgent }, { assert }) {
      let landed = false
      const slow = tool('slow', async (_, signal) => { await wait(60); if (!signal?.aborted) landed = true; return 'late' })
      const r = await runAgent('g', [slow], pass, limits)
      await wait(80)
      assert.equal(landed, false, 'the side effect landed after the model was told of the timeout')
      assert.match(observations(r)[0], /may still have taken effect/)
    },
  },
  {
    ...sketch,
    proves: 'the timer of a tool that answers in time is cleared, so no signal fires later',
    stubs: stubs(call('quick'), done('ok')),
    async run({ runAgent }, { assert }) {
      let seen
      const r = await runAgent('g', [tool('quick', async (_, signal) => { seen = signal; return 'fine' })], pass, limits)
      await wait(50)
      assert.equal(seen?.aborted, false)
      assert.deepEqual(observations(r), ['fine'])
    },
  },
  {
    ...sketch,
    proves: 'polling with one identical call that succeeds is not a stuck loop',
    stubs: stubs(call('poll'), call('poll'), call('poll'), call('poll'), done('ready')),
    async run({ runAgent }, { assert }) {
      const r = await runAgent('g', [tool('poll', async () => 'pending')], pass, limits)
      assert.equal(r.status, 'done')
    },
  },
  {
    ...sketch,
    proves: 'a loop that alternates between two failing calls stops as stuck before the turn limit',
    stubs: stubs(call('a'), call('b'), call('a'), call('b'), call('a'), call('b'), call('a'), call('b')),
    async run({ runAgent }, { assert }) {
      const bad = name => tool(name, async () => { throw new Error('no') })
      const r = await runAgent('g', [bad('a'), bad('b')], pass, limits)
      assert.deepEqual([r.status, r.turns], ['stuck', 5])
    },
  },
  {
    ...sketch,
    proves: 'a missing tool, a refused call and a tool that throws at once all come back as observations',
    stubs: stubs(call('ghost'), call('forbidden'), call('throws'), done('ok')),
    async run({ runAgent }, { assert }) {
      const tools = [tool('forbidden', async () => 'ran'), tool('throws', () => { throw new Error('bad args') })]
      const r = await runAgent('g', tools, pass, limits)
      assert.equal(r.status, 'done')
      assert.deepEqual(observations(r), ['no such tool: ghost', 'refused: forbidden is not permitted here', 'tool failed: bad args'])
    },
  },
  {
    ...sketch,
    proves: 'a claim of success is sent back until the outside check passes, and the turn limit and token budget end the run',
    stubs: stubs(done('fixed')),
    async run({ runAgent }, { assert }) {
      let checks = 0
      const second = await runAgent('g', [], async () => (++checks < 2 ? 'red' : null), limits)
      assert.deepEqual([second.status, second.turns], ['done', 2])
      const never = await runAgent('g', [], async () => 'red', limits)
      assert.deepEqual([never.status, never.turns], ['turn-limit', limits.turns])
      const poor = await runAgent('g', [], pass, { ...limits, tokens: 5 })
      assert.equal(poor.status, 'budget-exhausted')
    },
  },
  {
    ...example,
    proves: 'the transcript holds the model\'s own call, a short summary and a pointer to the full output, which is kept in a file',
    stubs: build({ kind: 'call', message: 'my call: edit', call: 'edit' }, { kind: 'done', message: 'done' }),
    async run({ fixBuild }, { assert, stubs: { files, seen, builds } }) {
      builds.push(0)
      assert.equal(await fixBuild('goal'), 'fixed')
      assert.deepEqual(seen.at(-1).slice(0, 2), ['goal', 'my call: edit'])
      assert.match(seen.at(-1)[2], /^short\n.*turn-1\.log$/)
      assert.equal(files['turn-1.log'], 'ran edit')
    },
  },
  {
    ...example,
    proves: 'a red build sends the claim of success back with the failure, and the loop ends after 15 turns',
    stubs: build({ kind: 'done', message: 'done' }),
    async run({ fixBuild }, { assert, stubs: { files, seen } }) {
      assert.equal(await fixBuild('goal'), 'budget exhausted')
      assert.equal(seen.length, 15)
      assert.equal(files['turn-15.log'], 'red')
    },
  },
  {
    ...example,
    proves: 'text that the model asks to read reaches it uncut, and other output is cut to a summary',
    stubs: build({ kind: 'call', message: 'read it', call: { kind: 'read' } }, { kind: 'call', message: 'edit it', call: { kind: 'edit' } }),
    async run({ fixBuild }, { assert, stubs: { seen } }) {
      await fixBuild('goal')
      assert.equal(seen[1].at(-1), 'ran [object Object]')
      assert.match(seen[2].at(-1), /^short\nfull output: /)
    },
  },
]
