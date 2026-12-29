const TTL = 60_000
/** What the table fence did to its stand-ins. */
const seen = {}

export default [
  {
    has: 'const maxEntries',
    proves: 'at the cap the least recently used key leaves, not a key that was just read or rewritten',
    get: ['get', 'set', 'store', 'maxEntries'],
    run({ get, set, store, maxEntries }, { assert }) {
      for (let i = 0; i < maxEntries; i++) set(`k${i}`, i, TTL)
      assert.equal(get('k0'), 0)
      set('k1', 'new', TTL)
      assert.equal(store.size, maxEntries, 'a rewrite at the cap evicts nothing')
      set('x', 1, TTL)
      assert.equal(store.size, maxEntries)
      assert.equal(get('k0'), 0, 'the key just read stays')
      assert.equal(get('k1'), 'new', 'the key just rewritten stays')
      assert.equal(get('k2'), undefined, 'the least recently used key leaves')
    },
  },
  {
    has: 'const maxEntries',
    proves: 'a caller cannot change the cached object, and an expired or unknown key is a miss on each call',
    get: ['get', 'set', 'store'],
    run({ get, set, store }, { assert }) {
      set('flag', { on: true }, TTL)
      assert.throws(() => { 'use strict'; get('flag').on = false }, TypeError)
      assert.deepEqual(get('flag'), { on: true })
      set('old', 1, -1)
      assert.equal(get('old'), undefined)
      assert.equal(get('old'), undefined)
      assert.equal(store.has('old'), false)
      assert.equal(get('never'), undefined)
      assert.throws(() => set('flag', Buffer.from('x'), TTL), TypeError)
      assert.deepEqual(get('flag'), { on: true }, 'a value that cannot be frozen leaves the old entry')
    },
  },
  {
    has: 'async function load()',
    proves: 'the table is loaded before the server listens, and a failed reload raises an alert and keeps the old table',
    get: ['table'],
    stubs: () => {
      const log = []
      Object.assign(seen, { log, down: false, tick: undefined })
      return {
        source: { loadRates: async () => { if (seen.down) throw new Error('down'); log.push('load'); return [{ code: 'EUR', rate: 1 }] } },
        setInterval: fn => { seen.tick = fn },
        alertStaleTable: () => log.push('alert'),
        server: { listen: () => log.push('listen') },
        port: 0,
      }
    },
    async run({ table }, { assert }) {
      assert.deepEqual(seen.log, ['load', 'listen'])
      seen.down = true
      await seen.tick()
      await seen.tick()
      assert.deepEqual(seen.log, ['load', 'listen', 'alert', 'alert'])
      assert.equal(table.get('EUR').rate, 1)
      assert.ok(Object.isFrozen(table.get('EUR')))
    },
  },
]
