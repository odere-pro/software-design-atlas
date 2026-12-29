/** Stand-ins for what the order chain calls; each records that it ran. */
const world = ({ parsed, users = [], charge = u => ({ ok: true, value: `receipt ${u?.id}` }) }) => () => {
  const log = []
  return {
    log,
    req: 'raw',
    parseRequest: r => { log.push(['parse', r]); return parsed },
    users: { get: id => { log.push(['lookup', id]); return users.find(u => u.id === id) } },
    chargeCard: u => { log.push(['charge', u]); return charge(u) },
    report: e => { log.push(['report', e]) },
  }
}
const ann = { id: 'ann' }
const order = { has: 'const charged =', get: ['charged'] }
const sketch = { has: 'class Result<T, E>', get: ['Result', 'safeDivide', 'outcome'] }

export default [
  {
    ...order,
    proves: 'when the user is not found, the charge step never runs and the one handler gets the labelled error',
    stubs: world({ parsed: { ok: true, value: 'bob' }, users: [ann] }),
    run(_, { assert, stubs }) {
      assert.deepEqual(stubs.log, [['parse', 'raw'], ['lookup', 'bob'], ['report', 'find user: no such user']])
    },
  },
  {
    ...order,
    proves: 'a request that does not parse skips both later steps and reaches the same handler',
    stubs: world({ parsed: { ok: false, error: 'parse: bad json' }, users: [ann] }),
    run(_, { assert, stubs }) {
      assert.deepEqual(stubs.log, [['parse', 'raw'], ['report', 'parse: bad json']])
    },
  },
  {
    ...order,
    proves: 'when every step works, the card is charged once for the user found and nothing is reported',
    stubs: world({ parsed: { ok: true, value: 'ann' }, users: [ann] }),
    run({ charged }, { assert, stubs }) {
      assert.deepEqual(stubs.log, [['parse', 'raw'], ['lookup', 'ann'], ['charge', ann]])
      assert.deepEqual(charged, { ok: true, value: 'receipt ann' })
    },
  },
  {
    ...order,
    proves: 'an error returned by the last step reaches the handler too',
    stubs: world({ parsed: { ok: true, value: 'ann' }, users: [ann], charge: () => ({ ok: false, error: 'charge: declined' }) }),
    run(_, { assert, stubs }) {
      assert.deepEqual(stubs.log.at(-1), ['report', 'charge: declined'])
    },
  },
  {
    ...order,
    proves: 'a charge that answers later is awaited, so its declined error reaches the handler',
    stubs: world({
      parsed: { ok: true, value: 'ann' }, users: [ann],
      charge: async () => { await null; return { ok: false, error: 'charge: declined' } },
    }),
    run({ charged }, { assert, stubs }) {
      assert.deepEqual(charged, { ok: false, error: 'charge: declined' })
      assert.deepEqual(stubs.log.at(-1), ['report', 'charge: declined'])
    },
  },
  {
    ...sketch,
    proves: 'the printed chain ends in the divide error, and a step after a failure never runs',
    run({ Result, safeDivide, outcome }, { assert }) {
      assert.deepEqual([outcome.isOk, outcome.error], [false, 'divide by zero'])
      let ran = 0
      const end = safeDivide(1, 0).bind(x => { ran++; return Result.of(x) })
      assert.equal(ran, 0)
      assert.deepEqual([end.isOk, end.error], [false, 'divide by zero'])
    },
  },
  {
    ...sketch,
    proves: 'bind runs the step on the wrapped value and does not nest the wrappers',
    run({ Result, safeDivide }, { assert }) {
      const seen = []
      const end = Result.of(100).bind(x => { seen.push(x); return safeDivide(x, 5) })
      assert.deepEqual(seen, [100])
      assert.deepEqual([end.isOk, end.value], [true, 20])
    },
  },
  {
    ...sketch,
    proves: 'the type obeys the monad laws, on the good path and on the failed one',
    run({ Result, safeDivide }, { assert }) {
      const f = x => safeDivide(x, 5), g = x => safeDivide(x, 0)
      assert.deepEqual(Result.of(100).bind(f), f(100), 'left identity')
      for (const m of [Result.of(100), Result.err('e')]) {
        assert.deepEqual(m.bind(Result.of), m, 'right identity')
        for (const [a, b] of [[f, f], [f, g], [g, f]]) {
          assert.deepEqual(m.bind(a).bind(b), m.bind(x => a(x).bind(b)), 'associativity')
        }
      }
    },
  },
]
