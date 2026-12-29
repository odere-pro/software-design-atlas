/** A queue that hands out the given messages once, a table, and an app that keeps its routes. */
const world = ({ messages = [], rows = [], render = async () => 'u1', failAck = 0 } = {}) => {
  const seen = { running: 0, most: 0, renders: 0, sent: [], logged: [], routes: {}, options: undefined }
  const table = new Map(rows.map(r => [r.id, { ...r }]))
  let ackFailures = failAck
  const wrap = m => ({
    attempt: 1,
    ...m,
    calls: [],
    async ack() {
      if (ackFailures-- > 0) throw new Error('ack lost')
      this.calls.push('ack')
    },
    async nack(o) { this.calls.push('nack'); this.nackOptions = o },
    async deadLetter() { this.calls.push('dead') },
  })
  const wrapped = messages.map(wrap)
  return {
    seen,
    table,
    messages: wrapped,
    app: { get: (p, h) => { seen.routes[`GET ${p}`] = h }, post: (p, h) => { seen.routes[`POST ${p}`] = h } },
    db: {
      insert: async (_, r) => { table.set(r.id, { ...r }) },
      find: async (_, id) => (table.has(id) ? { ...table.get(id) } : undefined),
      update: async (_, id, patch) => { Object.assign(table.get(id), patch) },
    },
    queue: {
      send: async m => { seen.sent.push(m) },
      async *receive(options) { seen.options = options; yield* wrapped },
    },
    renderReport: async spec => {
      seen.renders++
      seen.most = Math.max(seen.most, ++seen.running)
      await new Promise(r => setTimeout(r, 5))
      seen.running--
      return render(spec)
    },
    console: { error: (...a) => seen.logged.push(a) },
  }
}
const response = () => {
  const r = { code: 200 }
  r.status = c => { r.code = c; return r }
  r.location = l => { r.at = l; return r }
  r.json = b => { r.body = b; return r }
  r.end = () => r
  return r
}
const queued = id => ({ id, state: 'queued', spec: {} })

export default [
  {
    has: 'app.post("/reports"',
    proves: 'the front end records the job, queues it and answers 202 with a status link',
    stubs: () => world(),
    async run(_, { assert, stubs }) {
      const res = response()
      await stubs.seen.routes['POST /reports']({ body: { month: 1 } }, res)
      assert.equal(res.code, 202)
      assert.equal(res.at, `/reports/${res.body.jobId}`)
      assert.equal(stubs.table.get(res.body.jobId).state, 'queued')
      assert.deepEqual(stubs.seen.sent, [{ jobId: res.body.jobId }])
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'a poll for a job that does not exist gets 404, not a crash',
    stubs: () => world(),
    async run(_, { assert, stubs }) {
      const res = response()
      await stubs.seen.routes['GET /reports/:id']({ params: { id: 'none' } }, res)
      assert.equal(res.code, 404)
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'the worker asks for no more parallel jobs than its loop runs',
    stubs: () => world({ messages: ['a', 'b', 'c', 'd'].map(jobId => ({ jobId })), rows: ['a', 'b', 'c', 'd'].map(queued) }),
    run(_, { assert, stubs }) {
      assert.equal(stubs.seen.renders, 4)
      assert.equal(stubs.seen.options?.concurrency ?? 1, stubs.seen.most)
      for (const m of stubs.messages) assert.deepEqual(m.calls, ['ack'])
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'a lost ack on the last attempt leaves a finished report done, and the worker takes the next job',
    stubs: () => world({ messages: [{ jobId: 'a', attempt: 5 }, { jobId: 'b' }], rows: [queued('a'), queued('b')], failAck: 1 }),
    run(_, { assert, stubs }) {
      assert.equal(stubs.table.get('a').state, 'done')
      assert.deepEqual(stubs.messages[0].calls, [])
      assert.equal(stubs.table.get('b').state, 'done')
      assert.equal(stubs.seen.logged.length, 1)
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'a redelivered job that is done is acknowledged and not rendered again',
    stubs: () => world({ messages: [{ jobId: 'a', attempt: 2 }], rows: [{ id: 'a', state: 'done' }] }),
    run(_, { assert, stubs }) {
      assert.equal(stubs.seen.renders, 0)
      assert.deepEqual(stubs.messages[0].calls, ['ack'])
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'a failed render is retried after a delay, and only the last attempt marks the job failed',
    stubs: () => world({
      messages: [{ jobId: 'a', attempt: 1 }, { jobId: 'b', attempt: 5 }],
      rows: [queued('a'), queued('b')],
      render: async () => { throw new Error('no font') },
    }),
    run(_, { assert, stubs }) {
      const [first, last] = stubs.messages
      assert.deepEqual(first.calls, ['nack'])
      assert.ok(first.nackOptions?.delaySeconds > 0, 'the retry has no delay')
      assert.equal(stubs.table.get('a').state, 'queued')
      assert.deepEqual(last.calls, ['dead'])
      assert.equal(stubs.table.get('b').state, 'failed')
    },
  },
  {
    has: 'app.post("/reports"',
    proves: 'a job whose attempts all ended without a result is marked failed and leaves the queue, with no new render',
    stubs: () => world({ messages: [{ jobId: 'a', attempt: 6 }], rows: [queued('a')] }),
    run(_, { assert, stubs }) {
      assert.equal(stubs.seen.renders, 0)
      assert.equal(stubs.table.get('a').state, 'failed')
      assert.deepEqual(stubs.messages[0].calls, ['dead'])
    },
  },
]
