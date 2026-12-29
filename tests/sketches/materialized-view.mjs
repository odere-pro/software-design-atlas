const has = 'class OrderTotalsView'
const get = ['OrderTotalsView', 'rebuild']

async function* stream(events) {
  yield* events
}

const a = { position: 0, customerId: 'c1', amountCents: 500 }
const b = { position: 1, customerId: 'c2', amountCents: 200 }
const c = { position: 2, customerId: 'c1', amountCents: 300 }

export default [
  {
    has,
    proves: 'an empty view answers 0, and each new event adds to the total of its customer',
    get,
    run({ OrderTotalsView }, { assert }) {
      const view = new OrderTotalsView()
      assert.equal(view.totalFor('c1'), 0)
      for (const event of [a, b, c]) view.apply(event)
      assert.equal(view.totalFor('c1'), 800)
      assert.equal(view.totalFor('c2'), 200)
    },
  },
  {
    has,
    proves: 'a redelivered event, or a redelivered run of events, is not counted twice',
    get,
    run({ OrderTotalsView }, { assert }) {
      const view = new OrderTotalsView()
      for (const event of [a, a, b, c, b, c]) view.apply(event)
      assert.equal(view.totalFor('c1'), 800)
      assert.equal(view.totalFor('c2'), 200)
    },
  },
  {
    has,
    proves: 'a rebuild gives a fresh view with the same totals, also from an empty stream, and it goes on from there',
    get,
    async run({ rebuild }, { assert }) {
      assert.equal((await rebuild(stream([]))).totalFor('c1'), 0)
      const view = await rebuild(stream([a, b, b]))
      assert.equal(view.totalFor('c1'), 500)
      view.apply(b)
      view.apply(c)
      assert.equal(view.totalFor('c1'), 800)
      assert.equal(view.totalFor('c2'), 200)
    },
  },
  { has: 'CREATE MATERIALIZED VIEW sales_by_region', notRun: 'it needs a PostgreSQL server' },
]
