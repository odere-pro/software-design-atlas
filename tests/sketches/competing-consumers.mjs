/** The names the last line of each sketch needs; a count of 0 starts no worker by itself. */
const idle = () => ({ workerCount: 0, jobQueue: {}, taskQueue: {}, runKycStep: async () => {} })
const never = new Promise(() => {})
const later = ms => new Promise(done => setTimeout(done, ms))

/** A table with a unique key on the message id: an insert waits for an open transaction that holds the same id. */
function orders() {
  const committed = new Set(), open = new Map()
  let applied = 0, failNext = false
  const transaction = async work => {
    let mine = null, end
    const tx = {
      processed: {
        has: async id => { await later(1); return committed.has(id) },
        add: async id => { mine = id },
        insertIfNew: async id => {
          while (open.has(id)) await open.get(id)
          if (committed.has(id)) return false
          open.set(id, new Promise(done => { end = done })); mine = id
          return true
        },
      },
      orders: { apply: async () => { await later(5); if (failNext) { failNext = false; throw new Error('down') } applied++ } },
    }
    try { await work(tx); if (mine) committed.add(mine) } finally { if (mine) open.delete(mine); end?.() }
  }
  return { db: { transaction }, count: () => applied, fail: () => { failNext = true } }
}
const message = acks => ({ id: 'm1', body: {}, ack: async () => { acks.push('ack') } })

/** One task row. A call that names the attempt it claimed changes the row only while that claim is the newest. */
function table() {
  const row = { status: 'pending', attempts: 0 }
  const settle = status => async (id, attempt = row.attempts) => {
    if (row.status === 'processing' && row.attempts === attempt) row.status = status
  }
  const claim = () => { row.status = 'processing'; row.attempts++; return { id: 't1', flowId: 'f1', type: 'verify_id', attempts: row.attempts } }
  return { row, claim, complete: settle('done'), release: settle('pending') }
}
const once = task => { let given = false; return async () => (given ? never : (given = true, task)) }

export default [
  {
    has: 'await db.transaction', get: ['handle'],
    proves: 'two copies that run one message at the same time apply it once',
    stubs: orders,
    async run({ handle }, { assert, stubs }) {
      const acks = []
      await Promise.all([handle(message(acks)), handle(message(acks))])
      assert.equal(stubs.count(), 1)
      await handle(message(acks))
      assert.equal(stubs.count(), 1, 'a later redelivery applied again')
      assert.equal(acks.length, 3)
    },
  },
  {
    has: 'await db.transaction', get: ['handle'],
    proves: 'a failed run sends no ack and leaves no id, so the redelivery does the work',
    stubs: orders,
    async run({ handle }, { assert, stubs }) {
      const acks = []
      stubs.fail()
      await assert.rejects(handle(message(acks)), /down/)
      assert.deepEqual(acks, [])
      await handle(message(acks))
      assert.equal(stubs.count(), 1)
    },
  },
  {
    has: 'async function worker', get: ['worker'],
    proves: 'a job that works is acked, a job that fails goes back, and the worker takes the next one',
    stubs: () => ({ ...idle(), handle: async job => { if (job === 'bad') throw new Error('bad') } }),
    async run({ worker }, { assert }) {
      const jobs = [null, 'bad', 'good'], log = []
      worker({
        receive: async () => (jobs.length ? jobs.shift() : never),
        ack: async job => { log.push(`ack ${job}`) }, nack: async job => { log.push(`nack ${job}`) },
      })
      await later(10)
      assert.deepEqual(log, ['nack bad', 'ack good'])
    },
  },
  {
    has: 'const claimSql', get: ['runConsumer'],
    proves: 'a late copy whose lease expired cannot release or complete the row a newer copy holds',
    stubs: idle,
    async run({ runConsumer }, { assert }) {
      for (const late of ['fails', 'works']) {
        const t = table()
        runConsumer({ ...t, claim: once(t.claim()) }, async () => {
          t.claim() // the lease expired, and a second copy claimed the row
          if (late === 'fails') throw new Error('late')
        })
        await later(10)
        assert.deepEqual(t.row, { status: 'processing', attempts: 2 }, `the late copy ${late}`)
      }
    },
  },
  {
    has: 'const claimSql', get: ['runConsumer', 'completeSql', 'releaseSql'],
    proves: 'the copy that holds the claim completes or releases it, and both statements check the claim',
    stubs: idle,
    async run({ runConsumer, completeSql, releaseSql }, { assert }) {
      for (const [end, work] of [['done', async () => {}], ['pending', async () => { throw new Error('bad') }]]) {
        const t = table()
        runConsumer({ ...t, claim: once(t.claim()) }, work)
        await later(10)
        assert.equal(t.row.status, end)
      }
      for (const sql of [completeSql, releaseSql]) assert.match(sql, /status = 'processing' AND attempts = \$2/)
    },
  },
]
