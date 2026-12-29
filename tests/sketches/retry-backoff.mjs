/** A response stand-in, and the error a call throws when its time limit passes. */
const reply = status => ({ status, ok: status < 400 })
const failure = name => Object.assign(new Error(name), { name })
const isTransient = err => ['TimeoutError', 'NetworkError'].includes(err.name)

/** Stand-ins for the loop in the example: each call takes the next outcome. */
const loop = (...outcomes) => () => {
  const calls = []
  return {
    calls,
    budgetMs: 5000,
    perAttemptMs: 50,
    req: {},
    isTransient,
    sleep: async () => {},
    callWithTimeout: async req => {
      calls.push(req)
      const next = outcomes[calls.length - 1]
      if (next instanceof Error) throw next
      return next
    },
  }
}

/** The example returns the reply at its top level, so the names handed to `run` are the reply. */
const inProcess = { get: ['withRetry', 'MAX_ATTEMPTS', 'BASE_MS', 'MAX_MS'], has: 'async function withRetry' }
const withRetryStubs = () => ({ isTransient, verifyDocument: async () => 'ok', personaId: 'p1', deadline: Date.now() + 1000 })
const queued = {
  has: 'async function runTask',
  get: ['nextRunAfter', 'runTask', 'claim', 'MAX_ATTEMPTS', 'MAX_MS'],
}
const db = () => {
  const queries = []
  return { queries, query: async (sql, args) => void queries.push({ sql, args }) }
}

export default [
  {
    has: 'const RETRYABLE',
    proves: 'a call that times out is tried again',
    stubs: loop(failure('TimeoutError'), reply(200)),
    run(res, { assert, stubs }) {
      assert.equal(res.status, 200)
      assert.equal(stubs.calls.length, 2)
    },
  },
  {
    has: 'const RETRYABLE',
    proves: 'a 503 is tried again and a bad request goes straight back',
    stubs: loop(reply(503), reply(400), reply(200)),
    run(res, { assert, stubs }) {
      assert.equal(res.status, 400)
      assert.equal(stubs.calls.length, 2)
    },
  },
  {
    ...inProcess,
    proves: 'the ceiling on the wait is reached before the attempts run out',
    stubs: withRetryStubs,
    run({ MAX_ATTEMPTS, BASE_MS, MAX_MS }, { assert }) {
      assert.ok(BASE_MS * 2 ** (MAX_ATTEMPTS - 2) > MAX_MS)
    },
  },
  {
    ...inProcess,
    proves: 'a permanent error is thrown after one call, and a brief one is retried',
    stubs: withRetryStubs,
    async run({ withRetry }, { assert }) {
      let calls = 0
      const failing = name => async () => { if (++calls === 1) throw failure(name); return calls }
      await assert.rejects(withRetry(failing('BadRequest'), Date.now() + 5000), /BadRequest/)
      assert.equal(calls, 1)
      calls = 0
      assert.equal(await withRetry(failing('TimeoutError'), Date.now() + 5000), 2)
    },
  },
  {
    ...queued,
    proves: 'the claim marks the task as running in the same statement that picks it',
    stubs: () => ({ isTransient, execute: async () => {} }),
    run({ claim }, { assert }) {
      assert.match(claim, /^UPDATE task SET status = 'running', locked_at = now\(\)/)
      assert.match(claim, /FOR UPDATE SKIP LOCKED LIMIT 1\)\s+RETURNING \*/)
    },
  },
  {
    ...queued,
    proves: 'the first wait is at most 30 seconds, and the 15-minute ceiling is reached while tries remain',
    stubs: () => ({ isTransient, execute: async () => {} }),
    run({ nextRunAfter, MAX_ATTEMPTS, MAX_MS }, { assert }) {
      const { random } = Math
      Math.random = () => 1
      try {
        const wait = attempts => nextRunAfter(attempts) - Date.now()
        const near = (got, want) => assert.ok(Math.abs(got - want) < 100, `${got} ms, not ${want}`)
        near(wait(1), 30_000)
        near(wait(MAX_ATTEMPTS - 1), MAX_MS)
      } finally {
        Math.random = random
      }
    },
  },
  {
    ...queued,
    proves: 'a brief failure goes back to pending, a permanent one to dead, a success to done',
    stubs: () => ({ isTransient, execute: async task => { if (task.fails) throw failure(task.fails) } }),
    async run({ runTask }, { assert }) {
      const store = db()
      await runTask(store, { id: 1, attempts: 0, fails: 'NetworkError' })
      await runTask(store, { id: 2, attempts: 0, fails: 'BadRequest' })
      await runTask(store, { id: 3, attempts: 0 })
      const states = store.queries.map(q => q.sql.match(/status = '(\w+)'/)[1])
      assert.deepEqual(states, ['pending', 'dead', 'done'])
      assert.equal(store.queries[0].args[1], 1)
    },
  },
]
