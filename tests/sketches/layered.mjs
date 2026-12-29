/** A database with two products that keeps every insert. */
function database({ insertFails = false } = {}) {
  const products = [{ id: 'pen', price: 2 }, { id: 'ink', price: 5 }]
  const inserts = []
  return {
    inserts,
    async query(sql, params) {
      if (sql.startsWith('select')) return products.filter((p) => params[0].includes(p.id))
      if (insertFails) throw new Error('database down')
      inserts.push(params)
      return []
    },
  }
}

const has = 'class OrderRepository'
const get = ['OrderController', 'OrderService', 'OrderRepository']
const stubs = () => ({})
const stack = ({ OrderController, OrderService, OrderRepository }, db) =>
  new OrderController(new OrderService(new OrderRepository(db)))

export default [
  {
    has,
    proves: 'the price comes from the database, so a price in the request changes nothing',
    get,
    stubs,
    async run(names, { assert }) {
      const db = database()
      const orders = stack(names, db)
      const items = [{ productId: 'pen', qty: 3, price: 0.01 }, { productId: 'ink', qty: 1 }]
      const view = await orders.placeOrder({ customerId: 'c1', items })
      assert.equal(view.total, 11)
      const [id, customer, total, saved] = db.inserts[0]
      assert.deepEqual([id, customer, total], [view.id, 'c1', 11])
      assert.deepEqual(JSON.parse(saved).map((i) => i.price), [2, 5])
      const second = await orders.placeOrder({ customerId: 'c1', items })
      assert.notEqual(second.id, view.id)
      assert.equal(db.inserts.length, 2)
    },
  },
  {
    has,
    proves: 'an empty order, a quantity that is not positive and an unknown product are refused before any insert',
    get,
    stubs,
    async run(names, { assert }) {
      const db = database()
      const place = (items) => stack(names, db).placeOrder({ customerId: 'c1', items })
      await assert.rejects(place([]), /positive total/)
      await assert.rejects(place([{ productId: 'ink', qty: 2 }, { productId: 'pen', qty: -1 }]), /quantity/)
      await assert.rejects(place([{ productId: 'ink' }]), /quantity/)
      await assert.rejects(place([{ productId: 'gold', qty: 1 }]), /unknown product gold/)
      assert.equal(db.inserts.length, 0)
    },
  },
  {
    has,
    proves: 'a failed insert reaches the caller, not an order that was never stored',
    get,
    stubs,
    async run(names, { assert }) {
      const orders = stack(names, database({ insertFails: true }))
      await assert.rejects(orders.placeOrder({ customerId: 'c1', items: [{ productId: 'pen', qty: 1 }] }), /database down/)
    },
  },
]
