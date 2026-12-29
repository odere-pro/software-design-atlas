const none = () => ({})
const DAY = '2026-03-04T00:00:00.000Z'

export default [
  {
    has: 'function parseOrder',
    proves: 'a raw order with the fields of its state becomes that variant, with no other field',
    get: ['parseOrder', 'describe'],
    stubs: none,
    run({ parseOrder, describe }, { assert }) {
      assert.deepEqual({ ...parseOrder({ status: 'pending' }) }, { status: 'pending' })
      const shipped = parseOrder({ status: 'shipped', shippedAt: DAY })
      assert.deepEqual(Object.keys(shipped).sort(), ['shippedAt', 'status'])
      assert.equal(shipped.shippedAt.toISOString(), DAY)
      assert.deepEqual({ ...parseOrder({ status: 'cancelled', reason: 'late' }) }, { status: 'cancelled', reason: 'late' })
      assert.equal(describe(shipped), `sent ${DAY}`)
    },
  },
  {
    has: 'function parseOrder',
    proves: 'a raw order that lacks a field of its state, carries a field of another state, or has a field of the wrong type, is rejected and never trimmed in silence',
    get: ['parseOrder'],
    stubs: none,
    run({ parseOrder }, { assert }) {
      for (const raw of [
        { status: 'shipped' },
        { status: 'shipped', shippedAt: 'soon' },
        { status: 'cancelled' },
        { status: 'lost' },
        { status: 'pending', shippedAt: DAY },
        { status: 'pending', reason: 'late' },
        { status: 'shipped', shippedAt: DAY, reason: 'late' },
        { status: 'cancelled', reason: 'late', shippedAt: DAY },
        { status: 'cancelled', reason: 42 },
        { status: 'shipped', shippedAt: true },
      ]) assert.throws(() => parseOrder(raw), /invalid order/, JSON.stringify(raw))
    },
  },
]
