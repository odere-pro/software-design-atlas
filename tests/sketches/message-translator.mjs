const order = o => ({ ord_id: '7', cust_name: 'Ada', amt_cents: 1999, ccy: 'usd', ...o })

/** The consumer schema check the sketch declares but does not define. */
const validAgainstConsumerSchema = o =>
  typeof o.orderId === 'string' &&
  typeof o.customer.name === 'string' &&
  /^-?\d+\.\d{2}$/.test(o.total.amount) &&
  typeof o.total.currency === 'string'

const send = (onLegacyOrder, raw) => {
  const out = []
  const dead = []
  onLegacyOrder(raw, o => out.push(o), (original, reason) => dead.push({ original, reason }))
  return { out, dead }
}

export default [
  {
    has: 'function toIso',
    proves: 'a day-first date becomes an ISO date, and a date that does not exist is rejected',
    get: ['toIso'],
    stubs: () => ({ test: () => {}, expect: () => {} }),
    run({ toIso }, { assert }) {
      assert.equal(toIso('13/04/2026'), '2026-04-13')
      assert.equal(toIso('03/04/2026'), '2026-04-03')
      for (const bad of ['31/02/2026', '04/13/2026', '', '13-04-2026']) assert.throws(() => toIso(bad), undefined, `accepted ${bad}`)
    },
  },
  {
    has: 'class OrderTranslator',
    proves: 'integer cents become an exact decimal string, with no float division',
    get: ['OrderTranslator'],
    stubs: () => ({ validAgainstConsumerSchema }),
    run({ OrderTranslator }, { assert }) {
      const amount = c => new OrderTranslator().translate(order({ amt_cents: c })).total.amount
      const want = [[1999, '19.99'], [5, '0.05'], [0, '0.00'], [100, '1.00'], [-5, '-0.05'], [-1999, '-19.99'], [9007199254740991, '90071992547409.91']]
      for (const [cents, text] of want) assert.equal(amount(cents), text)
    },
  },
  {
    has: 'class OrderTranslator',
    proves: 'a message that does not map or does not pass the check goes to the dead-letter channel with its original payload',
    get: ['onLegacyOrder'],
    stubs: () => ({ validAgainstConsumerSchema }),
    run({ onLegacyOrder }, { assert }) {
      const good = send(onLegacyOrder, order())
      assert.equal(good.out.length, 1)
      assert.equal(good.dead.length, 0)
      for (const bad of [{ ccy: undefined }, { cust_name: undefined }, { amt_cents: undefined }, { amt_cents: 19.5 }, { amt_cents: '1999' }]) {
        const raw = order(bad)
        const { out, dead } = send(onLegacyOrder, raw)
        assert.equal(out.length, 0, `published ${JSON.stringify(bad)}`)
        assert.equal(dead.length, 1)
        assert.equal(dead[0].original, raw)
      }
    },
  },
]
