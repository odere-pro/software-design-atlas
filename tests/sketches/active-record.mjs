/** A database with one table; `rows` holds what `queryOne` finds. */
function world(rows) {
  const log = []
  return {
    log,
    db: {
      queryOne: async (_sql, [id]) => rows[id],
      insert: async (table, cols) => (log.push(['insert', table, cols]), 7),
      update: async (table, id, cols) => log.push(['update', table, id, cols]),
    },
  }
}
const row42 = () => ({ 42: { id: 42, customer_id: 3, total: 1999 } })

export default [
  {
    has: 'class Order {',
    get: ['order'],
    proves: 'a loaded record saves its discounted total, in whole cents, to its own row',
    stubs: () => world(row42()),
    run({ order }, { assert, stubs }) {
      assert.equal(order.total, 1799)
      assert.deepEqual(stubs.log, [['update', 'orders', 42, { customer_id: 3, total: 1799 }]])
    },
  },
  {
    has: 'class Order {',
    get: ['Order'],
    proves: 'a new record is inserted once, and its second save updates the same row',
    stubs: () => world(row42()),
    async run({ Order }, { assert, stubs }) {
      stubs.log.length = 0
      const fresh = new Order({ customerId: 5, total: 100 })
      await fresh.save()
      await fresh.save()
      assert.deepEqual(stubs.log.map((c) => c[0]), ['insert', 'update'])
      assert.equal(fresh.id, 7)
      await assert.rejects(Order.find(1), /not found/)
    },
  },
]
