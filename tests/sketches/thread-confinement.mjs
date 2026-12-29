const workers = []
let handle
/** Stand-ins for both ends: every fake Worker feeds the one owner loop the sketch registers, and replies a turn later. */
const parentPort = {
  on: (_, fn) => { handle = fn },
  postMessage: reply => { parentPort.replies.push(reply) },
  replies: [],
}
class Worker {
  received = []
  constructor() { workers.push(this) }
  on(event, fn) { this[event] = fn }
  postMessage(msg) {
    this.received.push(msg)
    setImmediate(() => {
      handle(msg)
      this.message(parentPort.replies.pop())
    })
  }
}

export default [
  {
    has: 'const owners = Array.from',
    proves: 'a key always reaches the same owner, and each reply settles its own request and leaves nothing pending',
    get: ['send', 'pending', 'owners'],
    modules: { 'node:worker_threads': { Worker, parentPort } },
    async run({ send, pending, owners }, { assert }) {
      assert.equal(await send('get', 'a'), undefined, 'an empty store has no value')
      const keys = ['a', 'b', 'c', 'd', 'a long key', '']
      assert.deepEqual(await Promise.all(keys.map((k, i) => send('set', k, `v${i}`))), keys.map((_, i) => `v${i}`))
      assert.deepEqual(await Promise.all(keys.map(k => send('get', k))), keys.map((_, i) => `v${i}`))
      assert.equal(pending.size, 0)
      assert.equal(owners.length, 4)
      for (const k of keys) assert.equal(workers.filter(w => w.received.some(m => m.key === k)).length, 1, `owners of "${k}"`)
    },
  },
]
