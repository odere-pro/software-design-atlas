import { setTimeout as sleep } from 'node:timers/promises'

const never = () => new Promise(() => {})
const within = (assert, from, low, high) => {
  const took = performance.now() - from
  assert.ok(took >= low && took <= high, `took ${took} ms, not ${low} to ${high}`)
}

export default [
  {
    has: 'await callWithin(callB)',
    proves: 'a call that ignores its signal still ends the wait at the deadline, and the next call is never made',
    get: ['callWithin'],
    stubs: () => ({ callB: async () => 'b', callC: async () => 'c', callD: async () => 'd' }),
    async run({ callWithin }, { assert }) {
      const start = performance.now()
      assert.equal(await callWithin(async () => 'ok'), 'ok')
      await assert.rejects(callWithin(() => sleep(1200)), /deadline exceeded/)
      within(assert, start, 400, 900)
      await sleep(5)
      let called = false
      await assert.rejects(callWithin(async () => { called = true }), /deadline exceeded/)
      assert.equal(called, false)
    },
  },
  {
    has: 'await callWithin(callB)',
    proves: 'a call that throws before it returns a promise leaves no unhandled rejection when the timer fires',
    get: ['callWithin'],
    stubs: () => ({ callB: async () => 'b', callC: async () => 'c', callD: async () => 'd' }),
    async run({ callWithin }, { assert }) {
      const stray = []
      const note = reason => stray.push(reason)
      process.on('unhandledRejection', note)
      await assert.rejects(callWithin(() => { throw new Error('bad request') }), /bad request/)
      await sleep(650)
      process.off('unhandledRejection', note)
      assert.equal(stray.length, 0)
    },
  },
  {
    has: 'class Deadline',
    proves: 'two calls share one budget, a silent call ends at the deadline, and a spent deadline makes no call',
    get: ['Deadline'],
    stubs: () => ({
      personaId: 'p1',
      flowId: 'f1',
      idVendor: { verify: async () => ({ name: 'Ada' }) },
      sanctionsVendor: { screen: async () => 'clear' },
    }),
    async run({ Deadline }, { assert }) {
      const start = performance.now()
      const deadline = new Deadline(200)
      await deadline.run(() => sleep(120))
      let aborted = false
      await assert.rejects(deadline.run(signal => {
        signal.addEventListener('abort', () => { aborted = true })
        return never()
      }), /deadline exceeded/)
      within(assert, start, 180, 450)
      assert.equal(aborted, true)
      await sleep(5)
      let called = false
      await assert.rejects(deadline.run(async () => { called = true }), /already exceeded/)
      assert.equal(called, false)
      await assert.rejects(new Deadline(200).run(async () => { throw new Error('refused') }), /refused/)
    },
  },
]
