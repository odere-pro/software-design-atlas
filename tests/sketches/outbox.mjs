import { DatabaseSync } from 'node:sqlite'

/**
 * SQLite stands in for PostgreSQL, one transaction at a time, so `for update skip locked` is cut from
 * the query and how two relays share the rows is not tested.
 */
class Rejected extends Error {}

function database(rows) {
  const d = new DatabaseSync(':memory:')
  d.exec(`CREATE TABLE flow (id TEXT, state TEXT); CREATE TABLE outbox (seq INTEGER PRIMARY KEY, id TEXT, flow_id TEXT,
    topic TEXT, payload TEXT, published INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, failed INTEGER DEFAULT 0)`)
  for (const [id, flow] of rows) d.prepare('INSERT INTO outbox (id, flow_id, topic, payload) VALUES (?, ?, ?, ?)').run(id, flow, 't', id)
  const query = async (q, p = []) => d.prepare(q.replace('for update skip locked', '').replace(/\$(\d)/g, '?$1')).all(...p)
  const transaction = async fn => {
    d.exec('BEGIN')
    try { const out = await fn({ query }); d.exec('COMMIT'); return out } catch (e) { d.exec('ROLLBACK'); throw e }
  }
  return { transaction, row: id => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id) }
}

/** A receiver that throws what `faults` holds for a message id and records the rest. */
const receiver = faults => {
  const sent = []
  return { sent, deliver: async (_topic, _payload, { messageId }) => { if (faults[messageId]) throw faults[messageId]; sent.push(messageId) } }
}

const relay = { has: 'async function relayOnce', get: ['relayOnce'], stubs: () => ({ Rejected }) }

export default [
  {
    ...relay,
    proves: 'a rejected row stalls only its own flow, and the marks of the delivered rows are kept',
    async run({ relayOnce }, { assert }) {
      const db = database([['a1', 'a'], ['b1', 'b'], ['a2', 'a'], ['b2', 'b']])
      const hooks = receiver({ a1: new Rejected() })
      await relayOnce(db, hooks)
      await relayOnce(db, hooks)
      assert.deepEqual(hooks.sent, ['b1', 'b2'])
      assert.equal(db.row('a1').attempts, 2)
    },
  },
  {
    ...relay,
    proves: 'a row rejected five times is parked, and then the later rows of its flow go out',
    async run({ relayOnce }, { assert }) {
      const db = database([['a1', 'a'], ['a2', 'a']])
      const hooks = receiver({ a1: new Rejected() })
      for (let i = 0; i < 5; i++) await relayOnce(db, hooks)
      assert.equal(db.row('a1').failed, 1)
      assert.deepEqual(hooks.sent, [])
      await relayOnce(db, hooks)
      assert.deepEqual(hooks.sent, ['a2'])
    },
  },
  {
    ...relay,
    proves: 'an outage parks nothing: every row goes out in order once the receiver is back',
    async run({ relayOnce }, { assert }) {
      const db = database([['a1', 'a'], ['b1', 'b'], ['a2', 'a']])
      const down = new Error('connection refused')
      for (let i = 0; i < 20; i++) await relayOnce(db, receiver({ a1: down, b1: down, a2: down }))
      const hooks = receiver({})
      await relayOnce(db, hooks)
      assert.deepEqual(hooks.sent, ['a1', 'b1', 'a2'])
      await relayOnce(db, hooks)
      assert.equal(hooks.sent.length, 3)
    },
  },
  {
    ...relay,
    proves: 'an empty outbox sends nothing',
    async run({ relayOnce }, { assert }) {
      const hooks = receiver({})
      await relayOnce(database([]), hooks)
      assert.deepEqual(hooks.sent, [])
    },
  },
]
