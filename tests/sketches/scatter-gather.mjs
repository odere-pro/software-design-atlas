const has = 'sanctionsVendor.check'

/** A vendor that answers per list from `answers`: a boolean hit, 'error', or 'silent' (never answers). */
function world(answers) {
  const log = { asked: [], moves: [] }
  return {
    log,
    sanctionsVendor: {
      check: async ({ flowId, list }) => {
        log.asked.push([flowId, list])
        if (answers[list] === 'error') throw new Error('vendor down')
        if (answers[list] === 'silent') return new Promise(() => {})
        return { list, hit: answers[list] }
      },
    },
    flows: { transition: async (...a) => log.moves.push(a) },
  }
}

export default [
  {
    has: 'cheapestQuote',
    proves: 'every carrier is asked before the first answers, and the lowest price wins',
    get: ['cheapestQuote'],
    async run({ cheapestQuote }, { assert }) {
      let asked = 0
      const carrier = (price) => ({
        quote: async () => {
          asked += 1
          await null
          assert.equal(asked, 3)
          return { price }
        },
      })
      assert.deepEqual(await cheapestQuote({}, [carrier(9), carrier(4), carrier(7)]), { price: 4 })
    },
  },
  {
    has,
    proves: 'an empty list of sanctions lists clears nobody',
    get: ['screen'],
    stubs: () => world({}),
    async run({ screen }, { assert, stubs }) {
      await assert.rejects(screen('f1', 'p1', []), /no sanctions lists/)
      assert.deepEqual(stubs.log.moves, [])
    },
  },
  {
    has,
    proves: 'a failed or silent list leaves the flow undecided, and a retry can decide it',
    get: ['screen'],
    stubs: () => world({ un: false, eu: 'error', us: 'silent' }),
    async run({ screen }, { assert, stubs }) {
      await screen('f1', 'p1', ['un', 'eu'], 20)
      await screen('f1', 'p1', ['un', 'us'], 20)
      assert.deepEqual(stubs.log.moves, [])
      await screen('f1', 'p1', ['un'], 20)
      assert.deepEqual(stubs.log.moves, [['f1', 'cleared', 'all_lists_clear']])
    },
  },
  {
    has,
    proves: 'one hit rejects the persona and names the list',
    get: ['screen'],
    stubs: () => world({ un: false, eu: true }),
    async run({ screen }, { assert, stubs }) {
      await screen('f1', 'p1', ['un', 'eu'])
      assert.deepEqual(stubs.log.moves, [['f1', 'rejected', 'list_hit:eu']])
    },
  },
]
