const has = 'class PriceFeed'
const collect = (seen) => ({ onPrice: (symbol, price) => seen.push([symbol, price]) })

/** Runs `body` with console.error replaced, and returns what was logged. */
function withErrors(body) {
  const logged = []
  const real = console.error
  console.error = (...args) => logged.push(args)
  try {
    body()
  } finally {
    console.error = real
  }
  return logged
}

export default [
  {
    has,
    proves: 'a throwing observer is logged and the later observers still get the price',
    get: ['PriceFeed'],
    run({ PriceFeed }, { assert }) {
      const feed = new PriceFeed()
      const seen = []
      const boom = new Error('boom')
      feed.subscribe({ onPrice: () => { throw boom } })
      feed.subscribe(collect(seen))
      const logged = withErrors(() => feed.publish('ACME', 41.2))
      assert.deepEqual(seen, [['ACME', 41.2]])
      assert.equal(logged.length, 1)
      assert.equal(logged[0][1], boom)
    },
  },
  {
    has,
    proves: 'an unchanged price is skipped, a feed with no observers is safe, and an unsubscribed observer hears nothing',
    get: ['PriceFeed'],
    run({ PriceFeed }, { assert }) {
      const feed = new PriceFeed()
      feed.publish('ACME', 40)
      const seen = []
      const stop = feed.subscribe(collect(seen))
      feed.publish('ACME', 41.2)
      feed.publish('ACME', 41.2)
      stop()
      feed.publish('ACME', 42)
      assert.deepEqual(seen, [['ACME', 41.2]])
    },
  },
  {
    has,
    proves: 'a price written back from onPrice ends after one extra round, but a later observer gets the old price last',
    get: ['PriceFeed'],
    run({ PriceFeed }, { assert }) {
      const feed = new PriceFeed()
      const seen = []
      feed.subscribe({ onPrice: (symbol, price) => feed.publish(symbol, Math.round(price * 100) / 100) })
      feed.subscribe(collect(seen))
      feed.publish('ACME', 41.236)
      assert.deepEqual(seen, [['ACME', 41.24], ['ACME', 41.236]])
    },
  },
]
