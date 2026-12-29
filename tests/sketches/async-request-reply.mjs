import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

/**
 * SQLite stands in for PostgreSQL. Both insert with ON CONFLICT … DO NOTHING RETURNING and roll a
 * transaction back whole. The stand-in runs transactions one at a time, so how PostgreSQL makes a second
 * insert wait for the first is not tested. It compares `params` as text, where a jsonb column compares values.
 */
function stubs() {
  const d = new DatabaseSync(':memory:')
  d.exec(`CREATE TABLE operations (id TEXT PRIMARY KEY, caller_id TEXT, idempotency_key TEXT, state TEXT, params TEXT,
    resource_url TEXT, result TEXT, error TEXT, created_at INTEGER DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
    UNIQUE (caller_id, idempotency_key)); CREATE TABLE outbox (operation_id TEXT)`)
  d.function('gen_random_uuid', () => randomUUID())
  const fault = { outbox: false }
  const all = (q, p) => d.prepare(q.replace(/\$(\d)/g, '?$1'))
    .all(...p.map(v => (v && typeof v === 'object' ? JSON.stringify(v) : v)))
    .map(r => ('created_at' in r ? { ...r, created_at: new Date(r.created_at) } : r)) // the pg driver returns a Date
  const routes = {}
  const app = { post: (p, h) => { routes[`POST ${p}`] = h }, get: (p, h) => { routes[`GET ${p}`] = h } }
  // Express 5 answers 500 when an async handler rejects.
  async function call(route, { headers = {}, body, params = {}, callerId = 'c1' } = {}) {
    const out = { status: 200, headers: {}, body: undefined }
    const res = {
      status(s) { out.status = s; return res },
      sendStatus(s) { out.status = s; return res },
      set(k, v) { out.headers[k.toLowerCase()] = v; return res },
      location: u => res.set('Location', u),
      redirect(s, u) { out.status = s; return res.set('Location', u) },
      json(b) { out.body = b; return res },
    }
    try { await routes[route]({ header: n => headers[n], body, params, callerId }, res) } catch { return { status: 500, headers: {} } }
    return out
  }
  const q = {
    async oneOrNone(sql, p) { return all(sql, p)[0] ?? null },
    async none(sql, p) { if (fault.outbox && /outbox/.test(sql)) throw new Error('write failed'); all(sql, p) },
  }
  let turn = Promise.resolve()
  const tx = fn => (turn = turn.catch(() => {}).then(async () => {
    d.exec('BEGIN')
    try { const r = await fn(q); d.exec('COMMIT'); return r } catch (e) { d.exec('ROLLBACK'); throw e }
  }))
  return { d, call, app, fault, jobs: () => d.prepare('SELECT operation_id FROM outbox').all().map(r => r.operation_id), db: { ...q, tx } }
}

const has = 'app.post("/reports"'
const submit = (call, key, body = { month: 5 }, callerId) => call('POST /reports', { headers: key ? { 'Idempotency-Key': key } : {}, body, callerId })
const read = (call, id) => call('GET /operations/:id', { params: { id } })

export default [
  {
    has,
    proves: 'a retried submit returns the original operation and queues one job',
    stubs,
    async run(_, { assert, stubs: { call, jobs, d } }) {
      assert.equal((await submit(call)).status, 400)
      const [a, b, c] = await Promise.all([submit(call, 'k1'), submit(call, 'k1'), submit(call, 'k1')])
      for (const r of [a, b, c]) {
        assert.equal(r.status, 202)
        assert.equal(r.headers.location, `/operations/${a.body.id}`)
        assert.ok(Number(r.headers['retry-after']) > 0)
      }
      assert.deepEqual(jobs(), [a.body.id])
      await submit(call, 'k2')
      assert.equal(jobs().length, 2)
      d.prepare('UPDATE operations SET state = ? WHERE id = ?').run('succeeded', a.body.id)
      assert.equal((await submit(call, 'k1')).body.state, 'succeeded')
      assert.equal(jobs().length, 2)
    },
  },
  {
    has,
    proves: 'the status resource answers for each state, and Retry-After grows with age up to 60 s',
    stubs,
    async run(_, { assert, stubs: { call, d } }) {
      const { id } = (await submit(call, 'k1')).body
      const set = (sql, ...p) => d.prepare(`UPDATE operations SET ${sql} WHERE id = ?`).run(...p, id)
      const waits = []
      for (const age of [0, 60_000, 300_000, 3_600_000]) {
        set("state = 'running', created_at = ?", Date.now() - age)
        const r = await read(call, id)
        assert.equal(r.status, 200)
        assert.equal(r.body.state, 'running')
        waits.push(Number(r.headers['retry-after']))
      }
      assert.deepEqual(waits, [5, 11, 35, 60])
      set("state = 'failed', error = 'boom'")
      const failed = await read(call, id)
      assert.deepEqual([failed.status, failed.body, failed.headers], [200, { state: 'failed', error: 'boom' }, {}])
      set("state = 'succeeded', resource_url = '/reports/2025'")
      const done = await read(call, id)
      assert.deepEqual([done.status, done.headers.location], [303, '/reports/2025'])
      set("resource_url = NULL, result = 'r'")
      assert.deepEqual((await read(call, id)).body, { state: 'succeeded', result: 'r' })
      assert.equal((await read(call, 'gone')).status, 404)
    },
  },
  {
    has,
    proves: 'a 202 always covers queued work: when the outbox write fails, no job is left behind and a retry queues it',
    stubs,
    async run(_, { assert, stubs: { call, jobs, fault, d } }) {
      fault.outbox = true
      assert.equal((await submit(call, 'k1')).status, 500)
      assert.equal(d.prepare('SELECT count(*) AS n FROM operations').get().n, 0)
      fault.outbox = false
      const retry = await submit(call, 'k1')
      assert.equal(retry.status, 202)
      assert.deepEqual(jobs(), [retry.body.id])
    },
  },
  {
    has,
    proves: 'a key belongs to one caller and one request body',
    stubs,
    async run(_, { assert, stubs: { call, jobs } }) {
      const a = await submit(call, 'k1')
      assert.equal((await submit(call, 'k1', { month: 6 })).status, 422)
      const other = await submit(call, 'k1', { month: 5 }, 'c2')
      assert.equal(other.status, 202)
      assert.notEqual(other.body.id, a.body.id)
      assert.equal(jobs().length, 2)
      assert.equal((await call('GET /operations/:id', { params: { id: a.body.id }, callerId: 'c2' })).status, 404)
    },
  },
]
