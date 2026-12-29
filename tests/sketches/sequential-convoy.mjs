/** A stand-in for a broker with one group: it records what the consumer does with each message. */
function group(count, { deliveries = 1, renew = async () => {}, complete } = {}) {
  const log = []
  const waiting = Array.from({ length: count }, (_, i) => ({ categoryKey: 'order-7', sequence: i + 1, deliveries, body: null }))
  const lease = {
    next: async () => waiting.shift() ?? null,
    complete: async m => { if (complete) await complete(m); log.push(`complete ${m.sequence}`) },
    deadLetter: async m => { log.push(`deadLetter ${m.sequence}`) },
    park: async m => { log.push(`park ${m.sequence}`) },
    renew,
    close: async () => { log.push('close') },
  }
  return { log, broker: { acceptAnyGroup: async () => lease } }
}
const sketch = { has: 'interface GroupLease', get: ['runOneGroup'] }
const later = ms => new Promise(done => setTimeout(done, ms))

export default [
  {
    ...sketch,
    proves: 'messages of a group run in order, and no free group is a quiet return',
    async run({ runOneGroup }, { assert }) {
      const { log, broker } = group(3)
      await runOneGroup(broker, async m => { log.push(`handle ${m.sequence}`) }, 1000, 1)
      assert.deepEqual(log, ['handle 1', 'complete 1', 'handle 2', 'complete 2', 'handle 3', 'complete 3', 'close'])
      await runOneGroup({ acceptAnyGroup: async () => null }, async () => assert.fail('no group to handle'), 1000, 1)
    },
  },
  {
    ...sketch,
    proves: 'a message that always fails parks its group after 5 attempts, so no later message passes it',
    async run({ runOneGroup }, { assert }) {
      const { log, broker } = group(2)
      let calls = 0
      await runOneGroup(broker, async m => { calls++; assert.equal(m.sequence, 1, 'a later message ran'); throw new Error('bad') }, 1000, 1)
      assert.equal(calls, 5)
      assert.deepEqual(log, ['park 1', 'close'])
    },
  },
  {
    ...sketch,
    proves: 'a short outage passes between attempts, because the attempts wait',
    async run({ runOneGroup }, { assert }) {
      const { log, broker } = group(1)
      const upAt = Date.now() + 40
      await runOneGroup(broker, async () => { if (Date.now() < upAt) throw new Error('down') }, 1000, 10)
      assert.deepEqual(log, ['complete 1', 'close'])
    },
  },
  {
    ...sketch,
    proves: 'deliveries that ended in a crash count towards the limit',
    async run({ runOneGroup }, { assert }) {
      const { log, broker } = group(1, { deliveries: 6 })
      await runOneGroup(broker, async () => { log.push('handle') }, 1000, 1)
      assert.deepEqual(log, ['park 1', 'close'])
    },
  },
  {
    ...sketch,
    proves: 'a lost lease stops the consumer with no ack and no park, and a failed ack does not run the handler again',
    async run({ runOneGroup }, { assert }) {
      const lost = group(2, { renew: async () => { throw new Error('lease lost') } })
      await runOneGroup(lost.broker, async () => { await later(30) }, 5, 1)
      assert.deepEqual(lost.log, ['close'])
      let calls = 0
      const ack = group(2, { complete: async () => { throw new Error('lease lost') } })
      await assert.rejects(runOneGroup(ack.broker, async () => { calls++ }, 1000, 1), /lease lost/)
      assert.equal(calls, 1)
      assert.deepEqual(ack.log, ['close'])
    },
  },
]
