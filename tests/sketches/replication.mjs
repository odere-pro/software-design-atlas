const sketch = { has: 'class Primary', get: ['Primary', 'Replica'] }
const settle = () => new Promise((resolve) => setImmediate(resolve))

export default [
  {
    ...sketch,
    proves: 'an acknowledged write is already on the standby, for the first write and the second',
    async run({ Primary, Replica }, { assert }) {
      const standby = new Replica()
      const primary = new Primary(standby)
      assert.equal(standby.read('f1'), undefined)
      await primary.write('f1', 'open')
      assert.equal(standby.read('f1'), 'open')
      await primary.write('f1', 'closed')
      assert.equal(standby.read('f1'), 'closed')
    },
  },
  {
    ...sketch,
    proves: 'a write is not acknowledged while the standby has not confirmed it',
    async run({ Primary, Replica }, { assert }) {
      const standby = new Replica()
      let confirm
      standby.apply = () => new Promise((resolve) => (confirm = resolve))
      let acked = false
      const write = new Primary(standby).write('f1', 'open').then(() => (acked = true))
      await settle()
      assert.equal(acked, false)
      confirm()
      await write
      assert.equal(acked, true)
    },
  },
  {
    ...sketch,
    proves: 'a failed standby fails the write, and the next write meets the gap',
    async run({ Primary, Replica }, { assert }) {
      const standby = new Replica()
      const primary = new Primary(standby)
      const apply = standby.apply
      standby.apply = async () => { throw new Error('down') }
      await assert.rejects(primary.write('f1', 'open'), /down/)
      standby.apply = apply
      await assert.rejects(primary.write('f1', 'closed'), /gap in log/)
    },
  },
  {
    ...sketch,
    proves: 'a reader attached late, or to an empty log, catches up and follows',
    async run({ Primary, Replica }, { assert }) {
      const primary = new Primary(new Replica())
      const [early, late] = [new Replica(), new Replica()]
      primary.attach(early)
      await primary.write('f1', 'open')
      primary.attach(late)
      await primary.write('f2', 'open')
      await settle()
      for (const reader of [early, late]) assert.deepEqual([reader.read('f1'), reader.read('f2')], ['open', 'open'])
    },
  },
  {
    has: 'function pickNode',
    proves: 'a new session reads from a follower, and a session that just wrote reads from the leader for 1 s',
    get: ['pickNode', 'saveProfile'],
    stubs() {
      const clock = { now: 1e12 }
      return { clock, Date: { now: () => clock.now }, leader: { write: async () => {} }, anyFollower: () => 'follower' }
    },
    async run({ pickNode, saveProfile }, { assert, stubs }) {
      const session = {}
      assert.equal(pickNode(session), 'follower')
      await saveProfile(session, {})
      assert.equal(pickNode(session), stubs.leader)
      stubs.clock.now += 1_000
      assert.equal(pickNode(session), 'follower')
      stubs.leader.write = async () => { throw new Error('refused') }
      const failed = {}
      await assert.rejects(saveProfile(failed, {}), /refused/)
      assert.equal(pickNode(failed), 'follower')
    },
  },
]
