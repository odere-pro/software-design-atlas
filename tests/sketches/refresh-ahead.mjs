const settle = () => new Promise(r => setImmediate(r))
const MIN = 60_000

/** A clock the case moves; the sketch reads it through `Date.now()`. */
const clock = { t: 0, timers: new Map(), n: 0 }
const at = t => { clock.t = t; for (const [id, [due, fn]] of clock.timers) if (due <= t) { clock.timers.delete(id); fn() } }
const timers = {
  setTimeout: (fn, ms) => (clock.timers.set(++clock.n, [clock.t + ms, fn]), clock.n),
  clearTimeout: id => { clock.timers.delete(id) },
}
const errors = []

const example = {
  has: 'if (left < e.ttl * e.refreshAt',
  get: ['get'],
  stubs() {
    clock.t = 0
    const cache = new Map([['k', { value: 'old', expiresAt: MIN, ttl: MIN, refreshAt: 0.2 }]])
    const s = {
      Date: { now: () => clock.t }, cache, inFlight: new Set(), failures: [], calls: [],
      load: key => new Promise((resolve, reject) => s.calls.push({ key, resolve, reject })),
      onReloadFailure: e => { s.failures.push(e.message) },
    }
    return s
  },
}
const sketch = {
  has: 'class RefreshAheadCache',
  get: ['RefreshAheadCache'],
  stubs() {
    clock.t = 0
    errors.length = 0
    clock.timers.clear()
    return { ...timers, Date: { now: () => clock.t }, console: { error: (...a) => errors.push(a) } }
  },
}

/** A source whose calls the case answers by hand. */
function source() {
  const calls = []
  const load = key => new Promise((resolve, reject) => calls.push({ key, resolve, reject }))
  return { calls, load }
}
/** A cache of the page with `k` loaded at time 0. */
async function warm(RefreshAheadCache) {
  const src = source()
  const cache = new RefreshAheadCache(src.load)
  const first = cache.get('k')
  src.calls[0].resolve('v1')
  await first
  return { cache, src }
}

export default [
  {
    ...example,
    proves: 'past 48 s of a 60 s lifetime 100 readers start one reload and all get the old value; before 48 s none starts',
    async run({ get }, { assert, stubs: s }) {
      clock.t = 47_999
      assert.equal(await get('k'), 'old')
      assert.equal(s.calls.length, 0)
      clock.t = 48_001
      assert.deepEqual(new Set(await Promise.all(Array.from({ length: 100 }, () => get('k')))), new Set(['old']))
      assert.equal(s.calls.length, 1)
      s.calls[0].reject(new Error('down'))
      await settle()
      assert.deepEqual(s.failures, ['down'], 'a failed reload is reported')
      assert.equal(await get('k'), 'old', 'the old value serves on')
      assert.equal(s.calls.length, 2, 'the next read tries again')
    },
  },
  {
    ...example,
    proves: 'the new value lands: with a loader that fetches, as in the sketch of the page, readers get it after the reload',
    async run({ get }, { assert, stubs: s }) {
      clock.t = 50_000
      await get('k')
      s.calls[0].resolve('new')
      await settle()
      assert.equal(await get('k'), 'new', 'the reloaded value is dropped')
    },
  },
  {
    ...example,
    proves: 'the old entry serves only until its lifetime runs out, also in a cache that does not evict by itself',
    async run({ get }, { assert }) {
      clock.t = 60 * MIN
      const got = await Promise.race([get('k'), settle().then(() => 'waits for the load')])
      assert.equal(got, 'waits for the load', 'a value one hour old is served')
    },
  },
  {
    ...sketch,
    proves: 'readers of a hot key near expiry start one reload, never wait, and get the new value with a new lifetime',
    async run({ RefreshAheadCache }, { assert }) {
      const { cache, src } = await warm(RefreshAheadCache)
      clock.t = 47_999
      await cache.get('k')
      assert.equal(src.calls.length, 1, 'no reload while more than 20% remains')
      clock.t = 54_001
      assert.deepEqual(new Set(await Promise.all(Array.from({ length: 100 }, () => cache.get('k')))), new Set(['v1']))
      assert.equal(src.calls.length, 2, 'one reload, at the latest when 10% remains')
      src.calls[1].resolve('v2')
      await settle()
      clock.t = 54_001 + 47_000
      assert.equal(await cache.get('k'), 'v2')
      assert.equal(src.calls.length, 2, 'the lifetime was reset')
    },
  },
  {
    ...sketch,
    proves: '2,000 keys loaded in the same instant reload spread over 48 s to 54 s, about 330 a second',
    async run({ RefreshAheadCache }, { assert }) {
      const at = []
      const cache = new RefreshAheadCache(async () => { at.push(clock.t); return 1 })
      for (let k = 0; k < 2000; k++) await cache.get(k)
      at.length = 0
      for (clock.t = 47_000; clock.t <= 55_000; clock.t += 100) {
        for (let k = 0; k < 2000; k++) cache.get(k)
        await settle()
      }
      assert.equal(at.length, 2000)
      assert.ok(Math.min(...at) >= 48_000 && Math.max(...at) <= 54_100, `${Math.min(...at)} to ${Math.max(...at)}`)
      for (let s = 48; s < 54; s++) {
        const n = at.filter(t => t > s * 1000 && t <= (s + 1) * 1000).length
        assert.ok(n > 230 && n < 440, `${n} reloads in second ${s}`)
      }
    },
  },
  {
    ...sketch,
    proves: 'a failing reload is reported and the old value serves until its lifetime ends, not after',
    async run({ RefreshAheadCache }, { assert }) {
      const { cache, src } = await warm(RefreshAheadCache)
      clock.t = 55_000
      assert.equal(await cache.get('k'), 'v1')
      src.calls[1].reject(new Error('down'))
      await settle()
      assert.equal(errors.length, 1)
      clock.t = 59_999
      assert.equal(await cache.get('k'), 'v1')
      src.calls[2].reject(new Error('down'))
      await settle()
      clock.t = 60_000
      const read = cache.get('k')
      src.calls[3].reject(new Error('down'))
      await assert.rejects(read, /down/)
    },
  },
  {
    ...sketch,
    proves: 'a busy key stays warm: one reload that never answers does not end the background reloads of its key',
    async run({ RefreshAheadCache }, { assert }) {
      const { cache, src } = await warm(RefreshAheadCache)
      clock.t = 55_000
      await cache.get('k') // starts a reload whose reply is lost
      at(60_000)
      await settle()
      at(61_000)
      const miss = cache.get('k')
      src.calls[2].resolve('v2')
      await miss
      at(61_000 + 55_000)
      await settle()
      await cache.get('k')
      assert.equal(src.calls.length, 4, 'the key is never reloaded early again')
    },
  },
  {
    ...sketch,
    proves: 'a late reload never replaces a newer value, brings back a deleted one, or counts as new',
    async run({ RefreshAheadCache }, { assert }) {
      const newer = await warm(RefreshAheadCache)
      clock.t = 55_000
      await newer.cache.get('k')
      clock.t = 61_000
      const miss = newer.cache.get('k')
      newer.src.calls[2].resolve('v2')
      await miss
      newer.src.calls[1].resolve('v1 again')
      await settle()
      assert.equal(await newer.cache.get('k'), 'v2', 'the late reload replaced the newer value')

      clock.t = 0
      const deleted = await warm(RefreshAheadCache)
      clock.t = 55_000
      await deleted.cache.get('k')
      deleted.cache.store.delete('k')
      deleted.src.calls[1].resolve('v1 again')
      await settle()
      deleted.cache.get('k')
      assert.equal(deleted.src.calls.length, 3, 'the late reload brought the deleted value back')

      clock.t = 0
      const quiet = await warm(RefreshAheadCache)
      clock.t = 55_000
      await quiet.cache.get('k')
      clock.t = 10 * MIN
      quiet.src.calls[1].resolve('read at 55 s')
      await settle()
      quiet.cache.get('k')
      assert.equal(quiet.src.calls.length, 3, 'a reply nine minutes late counts as new')
    },
  },
  {
    ...sketch,
    proves: 'of two overlapping misses the load that started last wins, in either order of arrival',
    async run({ RefreshAheadCache }, { assert }) {
      for (const order of [[0, 1], [1, 0]]) {
        clock.t = 0
        const src = source()
        const cache = new RefreshAheadCache(src.load)
        cache.get('k')
        clock.t = 1_000
        cache.get('k')
        for (const n of order) { src.calls[n].resolve(`v${n}`); await settle() }
        assert.equal(await cache.get('k'), 'v1', `arrival ${order}`)
      }
    },
  },
  {
    ...example,
    proves: 'a reply that a newer value or a delete overtook is dropped, and a hung reload does not block the next entry',
    async run({ get }, { assert, stubs: s }) {
      clock.t = 50_000
      await get('k')
      s.cache.set('k', { value: 'newer', expiresAt: 51_000 + MIN, ttl: MIN, refreshAt: 0.2 })
      s.calls[0].resolve('late')
      await settle()
      assert.equal(await get('k'), 'newer')
      clock.t = 105_000
      await get('k') // starts a reload that hangs
      assert.equal(s.calls.length, 2)
      clock.t = 112_000
      const miss = get('k')
      s.calls[2].resolve('next')
      await miss
      clock.t = 165_000
      await get('k')
      assert.equal(s.calls.length, 4, 'the next entry is reloaded early')
      s.cache.delete('k')
      s.calls[3].resolve('late')
      await settle()
      assert.equal(s.cache.has('k'), false, 'the late reply brought a deleted value back')
    },
  },
]
