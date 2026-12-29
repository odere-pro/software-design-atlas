const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')

/** A clock that moves when `clock.now` is set, and a `fetch` that answers by the state of each host. */
function world() {
  const clock = { now: 1_000 }
  const state = {} // host -> 'refused' | 'timeout'; absent means it answers
  const hits = []
  return {
    clock,
    state,
    hits,
    Date: { now: () => clock.now },
    fetch: async (url) => {
      const host = new URL(url).host
      hits.push(host)
      if (state[host] === 'refused') throw refused()
      if (state[host] === 'timeout') throw timedOut()
      return new Response(host)
    },
  }
}

/** A registry with a `mode`: 'up' answers `list`, 'empty' answers nothing, 'down' throws. It counts its queries. */
function fakeRegistry(...hosts) {
  const r = {
    mode: 'up',
    queries: 0,
    list: hosts.map((h) => ({ id: h, url: `http://${h}`, expiresAt: Infinity })),
    resolve() {
      r.queries++
      if (r.mode === 'down') throw new Error('registry down')
      return r.mode === 'empty' ? [] : [...r.list]
    },
  }
  return r
}

const count = (hits, host) => hits.filter((h) => h === host).length
const sketch = { has: 'class Registry', get: ['Registry', 'Client'], stubs: world }

export default [
  {
    ...sketch,
    proves: 'the caller spreads its calls over the instances instead of sending them all to the first one',
    async run({ Registry, Client }, { assert, stubs }) {
      const registry = new Registry()
      for (const h of ['a', 'b', 'c', 'd']) registry.heartbeat('orders', h, `http://${h}`)
      for (let c = 0; c < 4; c++) {
        const client = new Client(registry, 'orders')
        for (let n = 0; n < 500; n++) await client.call('/')
      }
      for (const h of ['a', 'b', 'c', 'd']) {
        const n = count(stubs.hits, h)
        assert.ok(n > 350 && n < 650, `${h} got ${n} of 2000 calls`)
      }
    },
  },
  {
    ...sketch,
    proves: 'an empty answer from the registry does not replace the last good list',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a', 'b')
      const client = new Client(registry, 'orders')
      await client.call('/')
      registry.mode = 'empty'
      stubs.clock.now += 60_000
      assert.equal((await client.call('/')).status, 200)
    },
  },
  {
    ...sketch,
    proves: 'while the registry is down, a caller with a list keeps working and asks once for each refresh, not once for each call',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a', 'b')
      const client = new Client(registry, 'orders')
      await client.call('/')
      registry.mode = 'down'
      registry.queries = 0
      stubs.clock.now += 60_000
      for (let n = 0; n < 20; n++) assert.equal((await client.call('/')).status, 200)
      assert.equal(registry.queries, 1)
    },
  },
  {
    ...sketch,
    proves: 'instances that failed for a moment during a registry outage are tried again, so the last good list does not shrink to nothing',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a', 'b')
      const client = new Client(registry, 'orders')
      await client.call('/')
      registry.mode = 'down'
      Object.assign(stubs.state, { a: 'refused', b: 'refused' })
      await assert.rejects(client.call('/'), /no reachable instance/)
      stubs.state.a = stubs.state.b = undefined
      stubs.clock.now += 1_000
      assert.equal((await client.call('/')).status, 200)
    },
  },
  {
    ...sketch,
    proves: 'when every instance has failed, the calls that follow do not each ask the registry',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a', 'b')
      const client = new Client(registry, 'orders')
      Object.assign(stubs.state, { a: 'refused', b: 'refused' })
      for (let n = 0; n < 50; n++) await assert.rejects(client.call('/'), /no reachable instance/)
      assert.equal(registry.queries, 1)
    },
  },
  {
    ...sketch,
    proves: 'a refused call goes to another instance, and the refusing one gets no more calls before the next refresh',
    async run({ Client }, { assert, stubs }) {
      const client = new Client(fakeRegistry('a', 'b', 'c'), 'orders')
      stubs.state.b = 'refused'
      for (let n = 0; n < 100; n++) assert.equal((await client.call('/')).status, 200)
      assert.equal(count(stubs.hits, 'b'), 1)
    },
  },
  {
    ...sketch,
    proves: 'a call that times out is not sent again, because the instance may have done the work',
    async run({ Client }, { assert, stubs }) {
      const client = new Client(fakeRegistry('a', 'b'), 'orders')
      stubs.state.a = stubs.state.b = 'timeout'
      await assert.rejects(client.call('/'), { name: 'TimeoutError' })
      assert.equal(stubs.hits.length, 1)
    },
  },
  {
    ...sketch,
    proves: 'a caller that starts with no list fails while the registry is down, asks at most once a second, and works soon after it returns',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a')
      registry.mode = 'down'
      const client = new Client(registry, 'orders')
      for (let n = 0; n < 50; n++) await assert.rejects(client.call('/'), /no reachable instance/)
      assert.equal(registry.queries, 1)
      registry.mode = 'up'
      stubs.clock.now += 1_000
      assert.equal((await client.call('/')).status, 200)
    },
  },
  {
    ...sketch,
    proves: 'callers that start together do not refresh together',
    async run({ Client }, { assert, stubs }) {
      const registry = fakeRegistry('a')
      const clients = Array.from({ length: 100 }, () => new Client(registry, 'orders'))
      for (const c of clients) await c.call('/')
      registry.queries = 0
      stubs.clock.now += 5_000
      for (const c of clients) await c.call('/')
      assert.ok(registry.queries > 20 && registry.queries < 80, `${registry.queries} of 100 refreshed at 5 s`)
    },
  },
  {
    ...sketch,
    proves: 'one lost heartbeat and a 12 s pause evict nobody, a crashed instance leaves when its lease ends, a late heartbeat lists it again, and a graceful stop removes it at once',
    run({ Registry }, { assert, stubs }) {
      const registry = new Registry()
      const ids = () => registry.resolve('orders').map((i) => i.id)
      registry.heartbeat('orders', 'a', 'http://a')
      stubs.clock.now += 22_000
      assert.deepEqual(ids(), ['a'])
      stubs.clock.now += 8_000
      assert.deepEqual(ids(), [])
      registry.heartbeat('orders', 'a', 'http://a')
      assert.deepEqual(ids(), ['a'])
      assert.deepEqual(registry.resolve('unknown'), [])
      registry.deregister('orders', 'a')
      registry.deregister('unknown', 'a')
      assert.deepEqual(ids(), [])
    },
  },
]
