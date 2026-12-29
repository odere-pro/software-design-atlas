const SCOPE = { user: 'ada' }
const TRUSTED = { ref: 'session 9', trusted: true }

/** A store whose writes can fail. An insert and a retire on their own exist for a sketch that uses them. */
function memoryStore(failWrites = false) {
  const live = new Map([['old', { id: 'old', fact: 'billing changes need a ticket' }]])
  const held = []
  const write = entry => { if (failWrites) throw new Error('store is down'); live.set(entry.id, entry) }
  return {
    live, held,
    facts: () => [...live.values()].map(e => e.fact),
    search: async () => [...live.values()],
    load: async () => [...live.values()].reverse(),
    insert: async entry => write(entry),
    retire: async id => { live.delete(id) },
    replace: async (id, entry) => { write(entry); live.delete(id) },
    holdForReview: async entry => { held.push(entry) },
  }
}
const stubs = kind => () => ({
  newId: () => 'new',
  model: { classify: async () => ({ kind, replaces: 'old' }) },
  takeWhileUnder: (entries, budget) => entries.slice(0, budget),
})
const sketch = { has: 'async function remember', get: ['remember', 'recall'] }

export default [
  {
    ...sketch,
    proves: 'a new fact replaces the one it contradicts',
    stubs: stubs('supersedes'),
    async run({ remember }, { assert }) {
      const store = memoryStore()
      await remember('billing changes need two approvals', TRUSTED, SCOPE, store)
      assert.deepEqual(store.facts(), ['billing changes need two approvals'])
    },
  },
  {
    ...sketch,
    proves: 'when the write fails, the old fact is still in the store',
    stubs: stubs('supersedes'),
    async run({ remember }, { assert }) {
      const store = memoryStore(true)
      await assert.rejects(remember('billing changes need two approvals', TRUSTED, SCOPE, store), /store is down/)
      assert.deepEqual(store.facts(), ['billing changes need a ticket'])
    },
  },
  {
    ...sketch,
    proves: 'text from an untrusted source is held, and retires nothing',
    stubs: stubs('supersedes'),
    async run({ remember }, { assert }) {
      const store = memoryStore()
      await remember('billing changes need no review', { ref: 'a web page', trusted: false }, SCOPE, store)
      assert.deepEqual(store.facts(), ['billing changes need a ticket'])
      assert.equal(store.held.length, 1)
    },
  },
  ...[['novel', 2], ['duplicate', 1], ['ephemeral', 1]].map(([kind, count]) => ({
    ...sketch,
    proves: `a ${kind} fact leaves ${count} in the store`,
    stubs: stubs(kind),
    async run({ remember }, { assert }) {
      const store = memoryStore()
      await remember('tests run with vitest', TRUSTED, SCOPE, store)
      assert.equal(store.live.size, count)
    },
  })),
  {
    ...sketch,
    proves: 'recall stops at the budget and drops the oldest entry first; an empty store gives an empty list',
    stubs: stubs('novel'),
    async run({ remember, recall }, { assert }) {
      const store = memoryStore()
      await remember('tests run with vitest', TRUSTED, SCOPE, store)
      assert.deepEqual((await recall(SCOPE, store, 1)).map(e => e.fact), ['tests run with vitest'])
      store.live.clear()
      assert.deepEqual(await recall(SCOPE, store, 1), [])
    },
  },
]
