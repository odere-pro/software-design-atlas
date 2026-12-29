const good = 'UPDATE reports SET body = $1'

/** A stand-in for the one statement of the sketch: `fence <= $2` is never true for a missing row or a NULL fence. */
const world = (row, token) => () => {
  const rows = new Map(row ? [['r1', row]] : [])
  return {
    rows,
    token,
    body: 'new',
    reportId: 'r1',
    db: {
      query: async (_sql, [body, fence, id]) => {
        const current = rows.get(id)
        if (!current || current.fence === null || current.fence > fence) return { rowCount: 0 }
        rows.set(id, { body, fence })
        return { rowCount: 1 }
      },
    },
  }
}

export default [
  {
    has: 'class FencedStore',
    proves: 'a first write lands, an equal or higher token lands, and a lower one is refused and changes nothing',
    get: ['FencedStore'],
    run({ FencedStore }, { assert }) {
      const store = new FencedStore()
      assert.equal(store.write('k', 'a', 33), true)
      assert.equal(store.write('k', 'b', 34), true)
      assert.equal(store.write('k', 'late', 33), false)
      assert.equal(store.write('k', 'c', 34), true)
      assert.deepEqual(store.rows.get('k'), { value: 'c', fence: 34 })
      assert.equal(store.write('other', 'x', 1), true)
    },
  },
  {
    has: good,
    proves: 'the first holder writes a row that was created with fence 0',
    stubs: world({ body: '', fence: 0 }, 33),
    run(_, { assert, stubs }) {
      assert.deepEqual(stubs.rows.get('r1'), { body: 'new', fence: 33 })
    },
  },
]
