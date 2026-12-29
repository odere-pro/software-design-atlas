/** Three services that remember what stands. `mode[step]` is 'refuse' (nothing happened) or 'lost' (it committed, the reply did not arrive). */
function services(mode = {}) {
  const stands = new Set()
  const calls = []
  const act = name => async () => {
    calls.push(name)
    if (mode[name] === 'refuse') throw new Error(`${name} refused`)
    stands.add(name)
    if (mode[name] === 'lost') throw new Error(`${name} timed out`)
  }
  const undo = (name, of) => async () => {
    calls.push(name)
    if (mode[name] === 'refuse') throw new Error(`${name} refused`)
    stands.delete(of)
  }
  return { stands, calls, act, undo }
}

/**
 * The example is top-level code that rethrows, so a failed order would fail the load. Only the order that
 * succeeds runs here, and `has` holds the line that registers the courier undo.
 */
const example = 'undos.push(() => cancelCourier(order))'
function exampleStubs() {
  const s = services()
  const parked = []
  return {
    ...s, parked, order: 'o-1', refundKey: 'r-1',
    reserveStock: s.act('reserve'), charge: s.act('charge'), bookCourier: s.act('book'),
    releaseStock: s.undo('release', 'reserve'), refund: s.undo('refund', 'charge'), cancelCourier: s.undo('cancel', 'book'),
    async retryWithBackoff(fn) { for (let i = 1; ; i++) try { return await fn() } catch (e) { if (i === 4) throw e } },
    parkForPerson: async (_, e) => { parked.push(e.message) },
  }
}

const sketch = 'async function runSaga'
const sagaStubs = () => {
  const noop = async () => {}
  const parked = []
  const service = { reserve: noop, release: noop, charge: noop, refund: noop, create: noop, cancel: noop }
  return { orderId: 'o-1', inventory: service, payment: service, shipping: service, parked, parkForRetry: async (_, e) => { parked.push(e.message) } }
}
const stepsOf = s => [['reserve', 'release'], ['charge', 'refund'], ['book', 'cancel']]
  .map(([a, u]) => ({ action: s.act(a), compensate: s.undo(u, a) }))

export default [
  {
    has: example,
    proves: 'an order that succeeds runs no undo',
    stubs: exampleStubs,
    run(_, { assert, stubs }) {
      assert.deepEqual(stubs.calls, ['reserve', 'charge', 'book'])
      assert.deepEqual(stubs.parked, [])
    },
  },
  {
    has: sketch,
    proves: 'a last step that commits and then times out is undone too, newest first',
    get: ['runSaga'],
    stubs: sagaStubs,
    async run({ runSaga }, { assert }) {
      const s = services({ book: 'lost' })
      await assert.rejects(runSaga(stepsOf(s)), /book timed out/)
      assert.deepEqual([...s.stands], [])
      assert.deepEqual(s.calls, ['reserve', 'charge', 'book', 'cancel', 'refund', 'release'])
    },
  },
  {
    has: sketch,
    proves: 'an undo that fails is handed on, and the other undos still run',
    get: ['runSaga'],
    stubs: sagaStubs,
    async run({ runSaga }, { assert, stubs }) {
      const s = services({ book: 'refuse', refund: 'refuse' })
      await assert.rejects(runSaga(stepsOf(s)), /book refused/)
      assert.deepEqual(stubs.parked, ['refund refused'])
      assert.deepEqual([...s.stands], ['charge'])
      await runSaga([])
    },
  },
]
