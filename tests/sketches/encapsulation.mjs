const item = (sku, qty, price) => ({ sku, qty, price })

export default [
  {
    has: 'class Order {\n  #items: Item[]',
    proves: 'an Order starts with one valid item, and no caller can change an item or the list past addItem',
    get: ['Order'],
    stubs: () => ({}),
    run({ Order }, { assert }) {
      assert.throws(() => new Order(item('A1', 0, 500)), /qty must be positive/)
      assert.throws(() => new Order(), TypeError)
      const order = new Order(item('A1', 2, 500))
      const own = item('B2', 1, 100)
      order.addItem(own)
      own.qty = 9
      order.items().push(item('C3', 1, 1))
      assert.throws(() => { 'use strict'; order.items()[0].qty = 7 }, TypeError)
      assert.equal(order.items().length, 2)
      assert.equal(order.total(), 1100)
    },
  },
]
