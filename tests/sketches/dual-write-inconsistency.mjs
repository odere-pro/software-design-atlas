/**
 * A database whose transaction is atomic, which the page takes as given. A write made outside
 * `tx` is durable at once. `crashAt` kills the process before that write, or before the commit.
 */
const world = crashAt => () => {
  const durable = { orders: [], outbox: [] }
  let step = 0
  const alive = () => { if (++step === crashAt) throw new Error('crash') }
  const order = { id: 'o-1', total: 40 }
  const db = {
    insert: async (table, row) => { alive(); durable[table].push(row) },
    async transaction(work) {
      const staged = []
      const tx = { insert: async (table, row) => { alive(); staged.push([table, row]) } }
      try {
        await work(tx)
        alive()
      } catch (e) {
        if (e.message !== 'crash') throw e
        return // The process is gone, and what was staged goes with it.
      }
      for (const [table, row] of staged) durable[table].push(row)
    },
  }
  return { db, order, durable }
}
const sketch = { has: 'insert("outbox"' }

export default [
  {
    ...sketch,
    proves: 'with no crash, the order row and an event row that carries the order are both committed',
    stubs: world(0),
    run(_, { assert, stubs: { durable, order } }) {
      assert.deepEqual(durable.orders, [order])
      assert.equal(durable.outbox.length, 1)
      assert.equal(durable.outbox[0].type, 'OrderPlaced')
      assert.deepEqual(durable.outbox[0].body, order)
    },
  },
  {
    ...sketch,
    proves: 'the event has an ID of its own and names its order apart, so a later event for that order is no repeat',
    stubs: world(0),
    run(_, { assert, stubs: { durable, order } }) {
      const [event] = durable.outbox
      assert.ok(event.id, 'the event has no ID')
      assert.notEqual(event.id, order.id, 'the event ID is the order ID')
      assert.equal(event.orderId, order.id, 'the event does not name its order')
    },
  },
  ...['before the first insert', 'between the two inserts', 'before the commit'].map((when, i) => ({
    ...sketch,
    proves: `a crash ${when} leaves neither row, so no order exists without its event`,
    stubs: world(i + 1),
    run(_, { assert, stubs: { durable } }) {
      assert.deepEqual(durable, { orders: [], outbox: [] })
    },
  })),
]
