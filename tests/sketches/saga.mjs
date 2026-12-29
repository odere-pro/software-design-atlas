/** `mode[step]` is 'refuse' (nothing happened) or 'lost' (it committed, the reply did not arrive). */
function stubs() {
  const mode = {}
  const stands = new Set()
  const calls = []
  const act = name => async () => {
    calls.push(name)
    if (mode[name] === 'refuse') throw new Error(`${name} refused`)
    stands.add(name)
    if (mode[name] === 'lost') throw new Error(`${name} timed out`)
  }
  const undo = (name, of) => async () => { calls.push(name); stands.delete(of) }
  return {
    mode, stands, calls,
    payments: { charge: act('charge'), refund: undo('refund', 'charge') },
    stock: { reserve: act('reserve'), release: undo('release', 'reserve') },
    shipping: { book: act('book'), cancel: undo('cancel', 'book') },
  }
}
const base = { has: 'payments.refund(o)', get: ['runSaga'], stubs }

export default [
  {
    ...base,
    proves: 'a saga that succeeds runs no undo',
    async run({ runSaga }, { assert, stubs: s }) {
      await runSaga('o-31')
      assert.deepEqual(s.calls, ['charge', 'reserve', 'book'])
    },
  },
  {
    ...base,
    proves: 'a charge that commits and then times out is refunded',
    async run({ runSaga }, { assert, stubs: s }) {
      s.mode.charge = 'lost'
      await assert.rejects(runSaga('o-31'), /charge timed out/)
      assert.deepEqual([...s.stands], [])
    },
  },
  {
    ...base,
    proves: 'a refused last step undoes the earlier steps, latest first',
    async run({ runSaga }, { assert, stubs: s }) {
      s.mode.book = 'refuse'
      await assert.rejects(runSaga('o-31'), /book refused/)
      assert.deepEqual(s.calls, ['charge', 'reserve', 'book', 'cancel', 'release', 'refund'])
      assert.deepEqual([...s.stands], [])
    },
  },
]
