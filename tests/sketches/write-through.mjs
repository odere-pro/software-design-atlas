const example = {
  has: 'async function save(',
  get: ['save'],
  stubs() {
    const s = { down: new Set(), rows: new Map(), entries: new Map([['k', 'old']]), ttls: [], logged: [] }
    const step = name => { if (s.down.has(name)) throw new Error(`${name} down`) }
    s.db = { put: async (k, v) => { step('db'); s.rows.set(k, v) } }
    s.cache = {
      set: async (k, v, o) => { step('set'); s.entries.set(k, v); s.ttls.push(o.ttlSeconds) },
      delete: async k => { step('delete'); s.entries.delete(k) },
    }
    s.log = { error: (...a) => s.logged.push(a) }
    return s
  },
}
const clock = { t: 0 }
const sketch = {
  has: 'class WriteThroughCache',
  get: ['WriteThroughCache'],
  stubs() { clock.t = 0; return { Date: { now: () => clock.t } } },
}
/** A store in memory that counts its reads and can refuse writes. */
function memory() {
  const s = { rows: new Map(), reads: 0, down: false }
  s.read = async k => { s.reads++; return s.rows.get(k) }
  s.write = async (k, v) => { if (s.down) throw new Error('store down'); s.rows.set(k, v) }
  return s
}

export default [
  {
    ...example,
    proves: 'a save writes the database, then the cache with a TTL; a second save replaces both',
    async run({ save }, { assert, stubs: s }) {
      await save('k', 'v1')
      await save('k', 'v2')
      assert.equal(s.rows.get('k'), 'v2')
      assert.equal(s.entries.get('k'), 'v2')
      assert.deepEqual(s.ttls, [300, 300])
    },
  },
  {
    ...example,
    proves: 'a failed database write rejects and leaves the cache alone',
    async run({ save }, { assert, stubs: s }) {
      s.down.add('db')
      await assert.rejects(save('k', 'v1'), /db down/)
      assert.equal(s.entries.get('k'), 'old')
    },
  },
  {
    ...example,
    proves: 'a failed cache update deletes the key; when the delete fails too, the save still succeeds and logs it',
    async run({ save }, { assert, stubs: s }) {
      s.down.add('set')
      await save('k', 'v1')
      assert.equal(s.entries.has('k'), false)
      assert.equal(s.logged.length, 0)
      s.entries.set('k', 'old')
      s.down.add('delete')
      await save('k', 'v2')
      assert.equal(s.rows.get('k'), 'v2')
      assert.equal(s.logged.length, 1)
    },
  },
  {
    ...sketch,
    proves: 'a read after a write hits the cache; a refused store write caches nothing; an expired entry is reloaded',
    async run({ WriteThroughCache }, { assert }) {
      const store = memory()
      const cache = new WriteThroughCache(store)
      assert.equal(await cache.get('k'), undefined)
      await cache.set('k', 'v1')
      assert.equal(await cache.get('k'), 'v1')
      assert.equal(store.reads, 1)
      store.down = true
      await assert.rejects(cache.set('k', 'v2'), /store down/)
      assert.equal(await cache.get('k'), 'v1')
      store.rows.set('k', 'direct')
      clock.t = 300_000
      assert.equal(await cache.get('k'), 'direct')
    },
  },
]
