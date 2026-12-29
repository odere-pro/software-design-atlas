const rows = [3, 1, 2].map(id => ({ id, name: `n${id}`, created: 10 - id }))
const db = { query: () => rows }
const sortBy = (list, key) => [...list].sort((a, b) => a[key] - b[key])
const shuffle = list => [...list].reverse()

export default [
  {
    has: 'function listUsers(db: Db, opts',
    proves: 'only the sandbox shuffles, and an order that the caller asks for holds in both environments',
    get: ['listUsers'],
    stubs: () => ({ sortBy, shuffle }),
    run({ listUsers }, { assert }) {
      const before = process.env.API_ENV
      const ids = opts => listUsers(db, opts).map(u => u.id)
      try {
        process.env.API_ENV = 'production'
        assert.deepEqual(ids(), [3, 1, 2])
        assert.deepEqual(ids({ order: 'id' }), [1, 2, 3])
        process.env.API_ENV = 'sandbox'
        assert.deepEqual(ids(), [2, 1, 3])
        assert.deepEqual(ids({ order: 'created' }), [3, 2, 1])
      } finally {
        if (before === undefined) delete process.env.API_ENV
        else process.env.API_ENV = before
      }
    },
  },
]
