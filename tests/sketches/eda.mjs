const settle = () => new Promise(r => setTimeout(r, 20))
const base = { chargeCard: async () => {}, notifyWarehouse: async () => {} }

export default [
  {
    has: 'class EventBus',
    proves: 'a consumer that fails or stalls touches neither the producer nor another consumer',
    get: ['EventBus', 'deadLetters'],
    stubs: () => base,
    async run({ EventBus, deadLetters }, { assert }) {
      const bus = new EventBus()
      const seen = []
      let tries = 0
      bus.on('T', async () => { tries++; throw new Error('down') })
      bus.on('T', () => new Promise(() => {}))
      const off = bus.on('T', async p => { seen.push(p) })
      bus.emit('T', 1)
      assert.deepEqual(seen, [], 'emit must return before any handler runs')
      bus.emit('T', 2)
      await settle()
      assert.deepEqual(seen, [1, 2])
      assert.equal(tries, 6)
      assert.equal(deadLetters.length, 2)
      off()
      bus.emit('T', 3)
      await settle()
      assert.deepEqual(seen, [1, 2])
    },
  },
  { has: 'insertIfAbsent', notRun: 'two calls on a generic transaction handle: a stand-in would only test itself' },
]
