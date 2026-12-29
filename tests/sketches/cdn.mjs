const settle = () => new Promise(r => setImmediate(r))

/** An origin whose fetches the case answers by hand. */
function byHand() {
  const calls = []
  return { calls, fetch: path => new Promise((resolve, reject) => calls.push({ path, resolve, reject })) }
}
const clock = { t: 0 }
const sketch = {
  has: 'class EdgeNode',
  get: ['EdgeNode'],
  stubs() { clock.t = 0; return { Date: { now: () => clock.t } } },
}

export default [
  {
    ...sketch,
    proves: 'an empty edge sends one fetch for concurrent misses, then answers from its copy until the TTL ends',
    async run({ EdgeNode }, { assert }) {
      const origin = byHand()
      const edge = new EdgeNode(origin)
      const both = [edge.serve('/a'), edge.serve('/a')]
      await settle()
      assert.equal(origin.calls.length, 1)
      origin.calls[0].resolve({ body: 'v1', ttlSeconds: 60 })
      assert.deepEqual(await Promise.all(both), ['v1', 'v1'])
      clock.t = 59_999
      assert.equal(await edge.serve('/a'), 'v1')
      assert.equal(origin.calls.length, 1)
      clock.t = 60_000
      const again = edge.serve('/a')
      origin.calls[1].resolve({ body: 'v2', ttlSeconds: 60 })
      assert.equal(await again, 'v2')
    },
  },
  {
    ...sketch,
    proves: 'a fetch that was running at a purge neither fills the cache nor removes the newer fetch',
    async run({ EdgeNode }, { assert }) {
      const origin = byHand()
      const edge = new EdgeNode(origin)
      const before = edge.serve('/a')
      edge.purge('/a')
      const after = edge.serve('/a')
      assert.equal(origin.calls.length, 2)
      origin.calls[0].resolve({ body: 'old', ttlSeconds: 60 })
      assert.equal(await before, 'old')
      await settle()
      const joined = edge.serve('/a')
      assert.equal(origin.calls.length, 2, 'the newer fetch is still shared')
      origin.calls[1].resolve({ body: 'new', ttlSeconds: 60 })
      assert.deepEqual(await Promise.all([after, joined]), ['new', 'new'])
      assert.equal(await edge.serve('/a'), 'new')
      assert.equal(origin.calls.length, 2)
    },
  },
  {
    ...sketch,
    proves: 'a failed fetch reaches the caller, caches nothing, and the next request asks the origin again',
    async run({ EdgeNode }, { assert }) {
      const origin = byHand()
      const edge = new EdgeNode(origin)
      const first = edge.serve('/a')
      origin.calls[0].reject(new Error('origin down'))
      await assert.rejects(first, /origin down/)
      const second = edge.serve('/a')
      origin.calls[1].resolve({ body: 'v1', ttlSeconds: 60 })
      assert.equal(await second, 'v1')
    },
  },
]
