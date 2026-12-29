/**
 * One database for the step's own effect and its marks; `db.tx` runs one transaction at a time and puts both
 * back when its callback throws, as a unique key and a rollback do in PostgreSQL. The old calls are kept too.
 */
function stubs() {
  const s = { effects: 0, marks: new Map() }
  const sent = [], acked = []
  const fault = { send: 0, save: 0 }
  let turn = Promise.resolve()
  const save = (key, v) => { if (fault.save-- > 0) throw new Error('crash before the mark'); s.marks.set(key, v) }
  return {
    s, sent, acked, fault,
    db: {
      tx: fn => (turn = turn.catch(() => {}).then(async () => {
        const old = { effects: s.effects, marks: new Map(s.marks) }
        try { return await fn({}) } catch (e) { Object.assign(s, old); throw e }
      })),
    },
    done: {
      async has(key) { return s.marks.has(key) },
      async add(key) { save(key, null) },
      async claim(_tx, key) { if (s.marks.has(key)) return false; s.marks.set(key, undefined); return true },
      async result(_tx, key) { return s.marks.get(key) },
      async save(_tx, key, v) { save(key, v) },
    },
    async send(to, msg) { if (fault.send-- > 0) throw new Error('crash before the forward'); sent.push({ to, msg }) },
    async ack(msg) { acked.push(msg.id) },
  }
}

const has = 'await ack(msg); // only after the forward succeeds'
const get = ['handle']
const message = () => ({ id: 'm1', hop: 0, slip: ['score', 'notify'], body: { amount: 9 } })
/** Adds a score to the body. It works for a handler that gets the message and for one that gets (tx, body). */
const scorer = s => async (...a) => {
  s.effects++
  const body = a.length > 1 ? a[1] : a[0].body
  return { ...body, score: 700 }
}

export default [
  {
    has, get, stubs,
    proves: 'a crash after the work and before the forward does not lose what the work added',
    async run({ handle }, { assert, stubs: x }) {
      x.fault.send = 1
      await handle(message(), scorer(x.s)).catch(() => {})
      assert.equal(x.acked.length, 0)
      await handle(message(), scorer(x.s))
      assert.equal(x.s.effects, 1)
      assert.equal(x.sent.length, 1)
      assert.equal(x.sent[0].msg.body.score, 700)
      assert.deepEqual(x.sent[0].msg.slip, ['notify'])
    },
  },
  {
    has, get, stubs,
    proves: 'a crash between the work and its mark leaves one effect after the redelivery',
    async run({ handle }, { assert, stubs: x }) {
      x.fault.save = 1
      await handle(message(), scorer(x.s)).catch(() => {})
      await handle(message(), scorer(x.s))
      assert.equal(x.s.effects, 1)
    },
  },
  {
    has, get, stubs,
    proves: 'two deliveries at the same time do the work once',
    async run({ handle }, { assert, stubs: x }) {
      await Promise.all([handle(message(), scorer(x.s)), handle(message(), scorer(x.s))])
      assert.equal(x.s.effects, 1)
      assert.ok(x.sent.every(m => m.msg.body.score === 700))
    },
  },
  {
    has, get, stubs,
    proves: 'a step listed twice on one slip runs twice, and the last step forwards nothing',
    async run({ handle }, { assert, stubs: x }) {
      await handle({ ...message(), slip: ['score', 'score'] }, scorer(x.s))
      await handle(x.sent[0].msg, scorer(x.s))
      assert.equal(x.s.effects, 2)
      assert.equal(x.sent.length, 1)
      assert.equal(x.acked.length, 2)
    },
  },
  {
    has: 'function step<T>(work',
    get: ['step'],
    proves: 'the wrapper forwards the new body to the next step, finishes on the last, and forwards nothing on a failure',
    stubs() {
      const sent = [], finished = []
      return { sent, finished, application: {}, async send(to, m) { sent.push({ to, m }) }, async done(id, body) { finished.push({ id, body }) } }
    },
    async run({ step }, { assert, stubs: { sent, finished } }) {
      sent.length = 0
      const inc = step(async n => n + 1)
      await inc({ correlationId: 'c', slip: ['a', 'b'], body: 1 })
      assert.deepEqual(sent, [{ to: 'b', m: { correlationId: 'c', slip: ['b'], body: 2 } }])
      await inc(sent[0].m)
      assert.deepEqual(finished, [{ id: 'c', body: 3 }])
      await assert.rejects(step(async () => { throw new Error('down') })({ correlationId: 'c', slip: ['a', 'b'], body: 1 }))
      assert.equal(sent.length, 1)
    },
  },
]
