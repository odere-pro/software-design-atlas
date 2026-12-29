const has = 'async function ramp'
const get = ['ramp', 'compare']
const ok = { requests: 9000, errorRate: 0.001, p99: 100 }
/** `next` is what the candidate reports: a value, or a function that may throw. */
const stubs = () => {
  const s = { weights: [], holds: 0, next: ok, old: ok }
  return {
    s,
    router: { setWeight: async (_, w) => { s.weights.push(w) } },
    hold: async () => { if (++s.holds > 1000) throw new Error('held for ever') },
    metrics: async t => t === 'old' ? s.old : typeof s.next === 'function' ? s.next() : s.next,
  }
}

export default [
  {
    has, get, stubs,
    proves: 'a healthy candidate climbs every step and is promoted',
    async run({ ramp }, { assert, stubs: { s } }) {
      await ramp('new', 'old')
      assert.deepEqual(s.weights, [1, 10, 25, 50, 100])
    },
  },
  {
    has, get, stubs,
    proves: 'a worse candidate goes back to zero, and the pipeline sees the reason',
    async run({ ramp }, { assert, stubs: { s } }) {
      s.next = { ...ok, errorRate: 0.006 }
      await assert.rejects(ramp('new', 'old'), /canary failed at 1%: errors/)
      assert.deepEqual(s.weights, [1, 0])
    },
  },
  {
    has, get, stubs,
    proves: 'too few requests hold again, and a late sample still promotes',
    async run({ ramp }, { assert, stubs: { s } }) {
      let calls = 0
      s.next = () => ++calls < 3 ? { ...ok, requests: 0 } : ok
      await ramp('new', 'old')
      assert.equal(s.weights.at(-1), 100)
    },
  },
  {
    has, get, stubs,
    proves: 'a step that never gets its sample ends at the deadline with zero weight',
    async run({ ramp }, { assert, stubs: { s } }) {
      s.next = { requests: 0, errorRate: 0, p99: 0 }
      await assert.rejects(ramp('new', 'old'), /no verdict at 1%/)
      assert.deepEqual([s.weights, s.holds], [[1, 0], 8])
    },
  },
  {
    has, get, stubs,
    proves: 'a metrics store that fails leaves no candidate at a middle weight',
    async run({ ramp }, { assert, stubs: { s } }) {
      s.next = () => { throw new Error('metrics down') }
      await assert.rejects(ramp('new', 'old'), /metrics down/)
      assert.deepEqual(s.weights, [1, 0])
    },
  },
  {
    has, get, stubs,
    proves: 'one error in 5,000 against a baseline with none does not abort, and 1 percent does',
    async run({ compare }, { assert, stubs: { s } }) {
      s.old = { ...ok, errorRate: 0 }
      s.next = { requests: 5000, errorRate: 1 / 5000, p99: 100 }
      assert.equal((await compare('new', 'old')).healthy, true)
      s.next = { requests: 5000, errorRate: 0.01, p99: 100 }
      assert.equal((await compare('new', 'old')).healthy, false)
    },
  },
  {
    has: 'function onCanary',
    get: ['onCanary'],
    stubs: () => ({ hash32: s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) }),
    proves: 'a user moves to the canary at most once as the weight rises, and back at zero',
    run({ onCanary }, { assert }) {
      for (let u = 0; u < 500; u++) {
        const seen = [1, 10, 25, 50, 100].map(w => onCanary(`u${u}`, w))
        assert.deepEqual(seen, [...seen].sort((a, b) => a - b))
        assert.deepEqual([seen.at(-1), onCanary(`u${u}`, 0)], [true, false])
      }
    },
  },
]
