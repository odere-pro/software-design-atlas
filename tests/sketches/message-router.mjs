const msg = (headers) => ({ headers, body: { any: 1 } })

/** A broker that records what reaches it, and refuses a publish while `down` is set. */
const stubs = () => {
  const s = { down: false, sent: [], acks: 0 }
  return {
    s,
    incoming: msg({ type: 'refund' }),
    async publish(channel, message) {
      await null
      if (s.down) throw new Error('broker down')
      s.sent.push([channel, message])
    },
  }
}

const main = 'class MessageRouter {'
const table = 'const rules: Rule[] = ['

export default [
  {
    has: main, get: ['router', 'MessageRouter'], stubs,
    proves: 'the first matching rule wins, and a message no rule claims goes to the dead-letter channel',
    run({ router, MessageRouter }, { assert }) {
      assert.equal(router.route(msg({ type: 'refund', priority: 'vip' })), 'refunds')
      assert.equal(router.route(msg({ priority: 'vip' })), 'support')
      assert.equal(router.route(msg({})), 'dead-letter')
      assert.equal(new MessageRouter([], 'dead-letter').route(msg({ type: 'refund' })), 'dead-letter')
    },
  },
  {
    has: main, get: ['handle'], stubs,
    proves: 'the input is acknowledged only after its forward is confirmed, and the message goes out unchanged',
    async run({ handle }, { assert, stubs: { s } }) {
      const m = msg({ type: 'refund' })
      const ack = async () => { assert.equal(s.sent.length, 1); s.acks++ }
      s.down = true
      await assert.rejects(handle(m, ack), /broker down/)
      assert.equal(s.acks, 0)
      s.down = false
      await handle(m, ack) // the redelivery
      assert.equal(s.acks, 1)
      assert.equal(s.sent[0][0], 'refunds')
      assert.equal(s.sent[0][1], m)
    },
  },
  {
    has: main, get: ['handle'], stubs,
    proves: 'a failed acknowledgement leads to a duplicate, not a loss',
    async run({ handle }, { assert, stubs: { s } }) {
      const m = msg({})
      await assert.rejects(handle(m, async () => { throw new Error('ack lost') }), /ack lost/)
      await handle(m, async () => {})
      assert.deepEqual(s.sent.map(([c]) => c), ['dead-letter', 'dead-letter'])
    },
  },
  {
    has: table, get: ['route'],
    proves: 'the tenant-tier header picks the queue, and a misspelled header goes to the dead-letter channel',
    run({ route }, { assert }) {
      assert.equal(route('1', new Headers({ 'tenant-tier': 'premium' })), 'fast')
      assert.equal(route('2', new Headers({ 'tenant-tier': 'standard' })), 'standard')
      assert.equal(route('3', new Headers({ 'tenant-teir': 'premium' })), 'dead-letter')
      assert.equal(route('4', new Headers()), 'dead-letter')
    },
  },
]
