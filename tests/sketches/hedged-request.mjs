const REPLICAS = ['a', 'b']

/**
 * Replicas that answer or fail after a set time and stop when their signal fires.
 * `plan` maps a replica to [milliseconds, answer]; an Error answer is thrown.
 */
function world(plan) {
  const log = { sent: [], cancelled: [] }
  const call = (replica, signal) =>
    new Promise((resolve, reject) => {
      log.sent.push(replica)
      const [ms, answer] = plan[replica]
      const timer = setTimeout(() => (answer instanceof Error ? reject(answer) : resolve(answer)), ms)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        log.cancelled.push(replica)
        reject(signal.reason)
      })
    })
  return { log, call }
}

const later = ms => new Promise(resolve => setTimeout(resolve, ms))
const never = () => new AbortController().signal

const sketch = 'spendToken: () => boolean'
const example = 'deadline: AbortSignal'

export default [
  {
    has: sketch,
    proves: 'a fast first answer sends no copy and spends no token, on each call',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const { log, call } = world({ a: [1, 'A'], b: [1, 'B'] })
      let spent = 0
      for (let i = 0; i < 2; i++) assert.equal(await hedged(REPLICAS, call, 40, () => ++spent > 0), 'A')
      await later(60)
      assert.deepEqual(log.sent, ['a', 'a'])
      assert.equal(spent, 0)
    },
  },
  {
    has: sketch,
    proves: 'a slow first replica is hedged, the copy wins and the slow attempt is cancelled',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const { log, call } = world({ a: [500, 'A'], b: [1, 'B'] })
      assert.equal(await hedged(REPLICAS, call, 10, () => true), 'B')
      assert.deepEqual(log.sent, ['a', 'b'])
      assert.ok(log.cancelled.includes('a'))
    },
  },
  {
    has: sketch,
    proves: 'with an empty budget no copy goes out, and the first attempt settles the call',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const slow = world({ a: [40, 'A'], b: [1, 'B'] })
      assert.equal(await hedged(REPLICAS, slow.call, 5, () => false), 'A')
      assert.deepEqual(slow.log.sent, ['a'])
      const down = world({ a: [1, new Error('down')], b: [1, 'B'] })
      await assert.rejects(hedged(REPLICAS, down.call, 20, () => false))
      assert.deepEqual(down.log.sent, ['a'])
    },
  },
  {
    has: sketch,
    proves: 'a copy that fails fast does not fail a slow success, and one replica alone is never hedged',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const { call } = world({ a: [50, 'A'], b: [1, new Error('down')] })
      assert.equal(await hedged(REPLICAS, call, 5, () => true), 'A')
      const single = world({ a: [30, 'A'] })
      assert.equal(await hedged(['a'], single.call, 5, () => true), 'A')
      assert.deepEqual(single.log.sent, ['a'])
    },
  },
  {
    has: example,
    proves: 'the first success wins: a failed copy loses to a slow success, and a failed first attempt hedges at once',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const badCopy = world({ a: [50, 'A'], b: [1, new Error('down')] })
      assert.equal(await hedged(badCopy.call, REPLICAS, 5, never()), 'A')
      const badFirst = world({ a: [1, new Error('down')], b: [1, 'B'] })
      assert.equal(await hedged(badFirst.call, REPLICAS, 5_000, never()), 'B')
      const both = world({ a: [1, new Error('down')], b: [1, new Error('down')] })
      await assert.rejects(hedged(both.call, REPLICAS, 5, never()), AggregateError)
    },
  },
  {
    has: example,
    proves: 'the losing copy is cancelled, and a fast answer sends no copy',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const slow = world({ a: [500, 'A'], b: [1, 'B'] })
      assert.equal(await hedged(slow.call, REPLICAS, 5, never()), 'B')
      assert.ok(slow.log.cancelled.includes('a'))
      const fast = world({ a: [1, 'A'], b: [1, 'B'] })
      assert.equal(await hedged(fast.call, REPLICAS, 20, never()), 'A')
      await later(40)
      assert.deepEqual(fast.log.sent, ['a'])
    },
  },
  {
    has: example,
    proves: 'the deadline ends the wait before and after the hedge, and sends no copy once it has passed',
    get: ['hedged'],
    async run({ hedged }, { assert }) {
      const before = world({ a: [2_000, 'A'], b: [2_000, 'B'] })
      await assert.rejects(hedged(before.call, REPLICAS, 1_000, AbortSignal.timeout(10)))
      assert.deepEqual(before.log.sent, ['a'])
      const after = world({ a: [2_000, 'A'], b: [2_000, 'B'] })
      await assert.rejects(hedged(after.call, REPLICAS, 5, AbortSignal.timeout(40)))
      assert.deepEqual(after.log.sent, ['a', 'b'])
    },
  },
]
