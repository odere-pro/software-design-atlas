/** A stand-in for the tables: it runs the reclaim guard on real Dates, and records every other statement. */
const makeDb = (row, { failOn } = {}) => {
  const log = []
  return {
    log,
    row,
    async query(sql, params) {
      log.push({ sql, params })
      if (failOn?.test(sql)) throw new Error('db down')
      if (/^\s*SELECT/.test(sql)) return result(row ? [{ ...row }] : [])
      if (/SET status = 'pending'/.test(sql)) {
        const [id, by, at] = params
        const hit = row && row.id === id && row.status === 'processing' && row.locked_by === by && +row.locked_at === +at
        if (hit) Object.assign(row, { status: 'pending', locked_by: null })
        return result([], hit ? 1 : 0)
      }
      return result([])
    },
  }
}
/** Both shapes the page reads: a list, and an object with `rows`. */
const result = (rows, rowCount = rows.length) => Object.assign([...rows], { rows, rowCount })
const claim = () => ({ id: 41, status: 'processing', locked_by: 'w1', locked_at: new Date(0) })
/** Renews the claim between the sweep's read and its write. */
const renewAfterRead = db => {
  const { query } = db
  db.query = async (sql, params) => {
    const out = await query(sql, params)
    if (/^\s*SELECT/.test(sql)) db.row.locked_at = new Date(999)
    return out
  }
  return db
}

export default [
  {
    has: 'sweeper_heartbeat',
    proves: 'a stale claim goes back, a renewed one stays, and a failed tick leaves no heartbeat',
    get: ['sweep'],
    async run({ sweep }, { assert }) {
      const stale = makeDb(claim())
      await sweep(stale, new Date(), 10)
      assert.equal(stale.row.status, 'pending')
      const renewed = renewAfterRead(makeDb(claim()))
      await sweep(renewed, new Date(), 10)
      assert.equal(renewed.row.status, 'processing')
      const down = makeDb(claim(), { failOn: /UPDATE jobs/ })
      await assert.rejects(sweep(down, new Date(), 10), /db down/)
      assert.ok(!down.log.some(q => /heartbeat/.test(q.sql)))
      await sweep(makeDb(null), new Date(), 10)
    },
  },
  {
    has: 'releaseIfUnchanged',
    proves: 'the first sketch hands back every stale task, and an empty read changes nothing',
    get: ['sweepOnce'],
    stubs: () => ({
      setInterval: () => 0,
      found: [{ id: 1 }, { id: 2 }],
      released: [],
      get tasks() {
        return { find: async () => this.found, releaseIfUnchanged: async t => this.released.push(t.id) }
      },
    }),
    async run({ sweepOnce }, { assert, stubs }) {
      await sweepOnce()
      assert.deepEqual(stubs.released, [1, 2])
    },
  },
  {
    has: 'WITH dead AS',
    proves: 'a renewed worker keeps its task, every statement is capped, and each message commits with its change',
    get: ['sweepOnce'],
    stubs: () => ({ setInterval: () => 0, withLeaderLock: () => {}, db: null }),
    async run({ sweepOnce }, { assert }) {
      const stale = makeDb(claim())
      await sweepOnce(stale)
      assert.equal(stale.row.status, 'pending')
      const renewed = renewAfterRead(makeDb(claim()))
      await sweepOnce(renewed)
      assert.equal(renewed.row.status, 'processing')
      const empty = makeDb(null)
      await sweepOnce(empty)
      assert.equal(empty.log.length, 3)
      for (const { sql, params } of empty.log) {
        assert.match(sql, /LIMIT \$\d/)
        assert.equal(new Set(sql.match(/\$\d/g)).size, params.length)
      }
      for (const { sql } of empty.log.slice(1)) assert.match(sql, /UPDATE[\s\S]+RETURNING id\)\s+INSERT INTO outbox/)
      await assert.rejects(sweepOnce(makeDb(claim(), { failOn: /outbox/ })), /db down/)
    },
  },
]
