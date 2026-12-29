const none = () => ({})

export default [
  {
    has: 'class Checkout',
    proves: 'use() swaps the pricing rule at run time, and the two rules are different algorithms, not one multiplier',
    get: ['Checkout', 'listPrice', 'memberPrice', 'cart'],
    stubs: none,
    run({ Checkout, listPrice, memberPrice, cart }, { assert }) {
      assert.equal(cart.total(100), 90)
      const own = new Checkout(listPrice)
      assert.equal(own.total(100), 100)
      own.use(memberPrice)
      for (const [subtotal, price] of [[0, 0], [30, 30], [50, 50], [100, 90], [150, 130]]) {
        assert.equal(own.total(subtotal), price)
      }
      own.use(listPrice)
      assert.equal(own.total(100), 100)
    },
  },
  {
    has: 'const carriers = new Map',
    proves: 'each carrier prices by its own rule, and an unknown name fails with a clear error',
    get: ['shipping'],
    stubs: none,
    run({ shipping }, { assert }) {
      assert.deepEqual(['flat', 'weight', 'express'].map(name => shipping({ kg: 4 }, name)), [5, 8, 27])
      for (const name of ['drone', 'toString', '']) assert.throws(() => shipping({ kg: 4 }, name), /unknown carrier/)
    },
  },
]
