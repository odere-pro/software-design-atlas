/** A table that serves `routes`, with a log of what is read and sent. */
function world(routes) {
  const log = { reads: 0, sent: [] }
  return {
    log,
    table: { snapshot: () => ((log.reads += 1), Object.freeze(routes)) },
    send: async (host) => log.sent.push(host),
    Math: { random: () => 0.8 },
  }
}

const has = 'class RouteTable'
const two = [{ host: 'a', weight: 3 }, { host: 'b', weight: 1 }]

export default [
  {
    has,
    proves: 'a reader captures the table once, picks a host by weight and sends after the snapshot is released',
    get: ['chooseHost'],
    stubs: () => world(two),
    run({ chooseHost }, { assert, stubs }) {
      assert.deepEqual(stubs.log, { reads: 1, sent: ['b'] })
      assert.equal(chooseHost(0), 'a')
      assert.equal(chooseHost(0.74), 'a')
      assert.equal(chooseHost(0.75), 'b')
    },
  },
  {
    has,
    proves: 'an empty table sends nothing',
    get: ['chooseHost'],
    stubs: () => world([]),
    run({ chooseHost }, { assert, stubs }) {
      assert.equal(chooseHost(0), undefined)
      assert.deepEqual(stubs.log.sent, [])
    },
  },
  {
    has,
    proves: 'concurrent adds are all kept, a held snapshot does not change, and a failed add does not stop later ones',
    get: ['RouteTable'],
    stubs: () => world(two),
    async run({ RouteTable }, { assert }) {
      const table = new RouteTable()
      const before = table.snapshot()
      await Promise.all([table.add(two[1]), table.add(two[0])])
      assert.equal(before.length, 0)
      assert.deepEqual(table.snapshot().map((r) => r.host), ['a', 'b'])
      await assert.rejects(table.add(null))
      await table.add({ host: 'c', weight: 2 })
      assert.deepEqual(table.snapshot().map((r) => r.host), ['a', 'c', 'b'])
    },
  },
]
