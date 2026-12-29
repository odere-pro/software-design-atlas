const has = 'const waiters = new Set'
const never = () => new Promise(() => {})

export default [
  {
    has,
    proves: 'a parked request wakes on an event, and an idle one ends empty at the timeout, also on an empty log',
    get: ['publish', 'handle'],
    async run({ publish, handle }, { assert }) {
      assert.deepEqual(await handle(0, 20), { status: 204, events: [] })
      const parked = handle(0, 5000)
      publish('a')
      assert.deepEqual(await parked, { status: 200, events: [{ id: 1, data: 'a' }] })
      assert.deepEqual(await handle(1, 20), { status: 204, events: [] })
    },
  },
  {
    has,
    proves: 'a cursor older than the window gets a reset reply, and the oldest cursor still covered gets every event',
    get: ['publish', 'handle'],
    async run({ publish, handle }, { assert }) {
      for (let i = 0; i < 1005; i++) publish('x')
      assert.deepEqual(await handle(4, 20), { status: 410, events: [] })
      const covered = await handle(5, 20)
      assert.equal(covered.status, 200)
      assert.equal(covered.events.length, 1000)
      assert.equal(covered.events[0].id, 6)
    },
  },
  {
    has,
    proves: 'a cursor from before a restart, newer than the last id, gets a reset reply and is not parked',
    get: ['publish', 'handle'],
    async run({ publish, handle }, { assert }) {
      assert.deepEqual(await handle(41, 20), { status: 410, events: [] })
      publish('x')
      assert.deepEqual(await handle(41, 20), { status: 410, events: [] })
      assert.deepEqual(await handle(1, 20), { status: 204, events: [] })
    },
  },
  {
    has,
    proves: 'on a reset reply the client reloads its state and asks again from the cursor the state gives',
    get: ['poll'],
    stubs: () => {
      const urls = []
      const replies = [
        { ok: false, status: 410 },
        { ok: true, status: 200, json: async () => [{ id: 8, data: 'b' }] },
      ]
      const waits = []
      const setTimeoutStub = (f, ms) => { waits.push(ms); return setTimeout(f, 0) }
      return { urls, waits, setTimeout: setTimeoutStub, fetch: async url => { urls.push(url); return replies.shift() ?? never() } }
    },
    async run({ poll }, { assert, stubs }) {
      const seen = []
      let reloads = 0
      poll('/events', e => seen.push(e.id), async () => { reloads++; return 7 }, 2)
      await new Promise(resolve => setTimeout(resolve, 50))
      assert.deepEqual(stubs.urls, ['/events?after=2', '/events?after=7', '/events?after=8'])
      assert.deepEqual(seen, [8])
      assert.equal(reloads, 1)
      assert.equal(stubs.waits.length, 1, 'a reset waits before the next request, so a repeated one cannot spin')
      assert.ok(stubs.waits[0] >= 500)
    },
  },
]
