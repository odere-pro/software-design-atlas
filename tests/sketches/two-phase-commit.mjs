const TIMEOUT = 30
const sleep = ms => new Promise(r => setTimeout(r, ms))

/** A participant that follows the page: it logs its promise, keeps its locks and waits for the outcome. */
function store(events, name, { vote = async () => true, failCommits = 0, down = false } = {}) {
  let state = 'idle'
  return {
    get state() { return state },
    get locked() { return state === 'prepared' },
    async prepare() {
      events.push(`${name}:prepare`)
      const yes = await vote()
      if (state === 'aborted') return false
      if (yes) state = 'prepared'
      return yes
    },
    async commit() {
      events.push(`${name}:commit`)
      if (failCommits-- > 0) throw new Error(`${name} unreachable`)
      assertPrepared(state, name)
      state = 'committed'
    },
    async abort() {
      events.push(`${name}:abort`)
      if (state === 'committed') throw new Error(`${name} told to abort after it committed`)
      state = 'aborted'
    },
    async listPrepared() {
      if (down) throw new Error(`${name} unreachable`)
      return state === 'prepared' ? ['t'] : []
    },
  }
}
function assertPrepared(state, name) {
  if (state !== 'prepared' && state !== 'committed') throw new Error(`${name} told to commit while ${state}`)
}

/** The log the page asks for: durable when the call returns, and the first decision stands. */
function decisionLog(events, { fail = false, pause = async () => {} } = {}) {
  const entries = new Map()
  return {
    entries,
    async decide(tx, d) {
      events.push('log:start')
      await pause(d)
      await sleep(5)
      if (fail) throw new Error('disk full')
      if (!entries.has(tx)) entries.set(tx, d)
      events.push(`log:${entries.get(tx)}`)
      return entries.get(tx)
    },
  }
}

const phaseTwo = events => events.findIndex(e => /:(commit|abort)$/.test(e) && !e.startsWith('log'))
const states = parts => parts.map(p => p.state)
const sketch = { has: 'async function twoPhaseCommit', get: ['twoPhaseCommit'] }
const recovery = { has: 'async function twoPhaseCommit', get: ['twoPhaseCommit', 'recover'] }

export default [
  {
    ...sketch,
    proves: 'every participant commits, and only after the decision is durable',
    async run({ twoPhaseCommit }, { assert }) {
      const events = []
      const parts = [store(events, 'a'), store(events, 'b')]
      const log = decisionLog(events)
      assert.equal(await twoPhaseCommit('t', parts, log, TIMEOUT), 'commit')
      assert.deepEqual(states(parts), ['committed', 'committed'])
      assert.ok(events.indexOf('log:commit') >= 0 && events.indexOf('log:commit') < phaseTwo(events), events.join())
    },
  },
  {
    ...sketch,
    proves: 'a no vote, a failed prepare or silence past the timeout aborts every participant',
    async run({ twoPhaseCommit }, { assert }) {
      const bad = {
        no: async () => false,
        failed: async () => { throw new Error('down') },
        silent: () => new Promise(() => {}),
        late: () => sleep(TIMEOUT * 2).then(() => true),
      }
      for (const [why, vote] of Object.entries(bad)) {
        const events = []
        const parts = [store(events, 'a'), store(events, 'b', { vote })]
        const log = decisionLog(events)
        assert.equal(await twoPhaseCommit('t', parts, log, TIMEOUT), 'abort', why)
        await sleep(TIMEOUT * 2)
        assert.deepEqual(states(parts), ['aborted', 'aborted'], why)
        assert.ok(events.indexOf('log:abort') < phaseTwo(events), why)
      }
    },
  },
  {
    ...sketch,
    proves: 'when the decision cannot be made durable, no participant is told an outcome',
    async run({ twoPhaseCommit }, { assert }) {
      const events = []
      const parts = [store(events, 'a'), store(events, 'b')]
      await assert.rejects(twoPhaseCommit('t', parts, decisionLog(events, { fail: true }), TIMEOUT))
      assert.equal(phaseTwo(events), -1)
      assert.deepEqual(parts.map(p => p.locked), [true, true], 'both stay in doubt')
    },
  },
  {
    ...recovery,
    proves: 'after a crash before the decision, a restart finds what the participants hold and aborts it through the log',
    async run({ twoPhaseCommit, recover }, { assert }) {
      const events = []
      const parts = [store(events, 'a'), store(events, 'b')]
      await assert.rejects(twoPhaseCommit('t', parts, decisionLog(events, { fail: true }), TIMEOUT))
      const log = decisionLog(events)
      await recover(parts, log)
      assert.deepEqual(states(parts), ['aborted', 'aborted'])
      assert.equal(log.entries.get('t'), 'abort', 'the abort is logged, so the old coordinator cannot commit later')
    },
  },
  {
    ...recovery,
    proves: 'a coordinator that pauses before its decision cannot commit what a standby aborted',
    async run({ twoPhaseCommit, recover }, { assert }) {
      const events = []
      const parts = [store(events, 'a'), store(events, 'b')]
      let wake
      const asleep = new Promise(r => { wake = r })
      const log = decisionLog(events, { pause: d => (d === 'commit' ? asleep : undefined) })
      const paused = twoPhaseCommit('t', parts, log, TIMEOUT)
      await sleep(TIMEOUT)
      await recover(parts, log)
      wake()
      assert.equal(await paused, 'abort', 'the caller must hear the decision that stands')
      assert.deepEqual(states(parts), ['aborted', 'aborted'])
      assert.ok(!events.includes('a:commit') && !events.includes('b:commit'), events.join())
    },
  },
  {
    ...recovery,
    proves: 'a commit that failed to arrive is sent again by recovery, even with another participant down',
    async run({ twoPhaseCommit, recover }, { assert }) {
      const events = []
      const parts = [store(events, 'a', { down: true }), store(events, 'b', { failCommits: 1 })]
      const log = decisionLog(events)
      await twoPhaseCommit('t', parts, log, TIMEOUT)
      assert.deepEqual(states(parts), ['committed', 'prepared'], 'b is in doubt, never aborted')
      await recover(parts, log)
      assert.deepEqual(states(parts), ['committed', 'committed'])
    },
  },
  {
    ...sketch,
    proves: 'once commit is logged, the caller is never told that the transaction failed',
    async run({ twoPhaseCommit }, { assert }) {
      const events = []
      const parts = [store(events, 'a', { failCommits: 1 }), store(events, 'b')]
      const log = decisionLog(events)
      const told = await twoPhaseCommit('t', parts, log, TIMEOUT).catch(e => `error: ${e.message}`)
      assert.equal(log.entries.get('t'), 'commit')
      assert.equal(told, 'commit', 'the transfer is committed, but the caller sees an error and may run it again')
    },
  },
]
