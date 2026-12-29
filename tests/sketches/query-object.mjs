const get = ['Query', 'toSql']

export default [
  {
    has: 'function toSql',
    get,
    proves: 'criteria become columns, and values and limit become parameters in order',
    run({ Query, toSql }, { assert }) {
      const q = new Query().where('status', '=', 'open').where('total', '>=', 10000).limit(50)
      assert.deepEqual(toSql('orders', q), {
        sql: 'SELECT * FROM orders WHERE order_status = $1 AND total_cents >= $2 LIMIT $3',
        params: ['open', 10000, 50],
      })
    },
  },
  {
    has: 'function toSql',
    get,
    proves: 'an empty query has no WHERE clause and no parameters, also on a second translation',
    run({ Query, toSql }, { assert }) {
      const q = new Query()
      assert.deepEqual(toSql('orders', q), { sql: 'SELECT * FROM orders', params: [] })
      assert.deepEqual(toSql('orders', q), { sql: 'SELECT * FROM orders', params: [] })
    },
  },
  {
    has: 'function toSql',
    get,
    proves: 'a field or an operator from outside the lists never reaches the SQL',
    run({ Query, toSql }, { assert }) {
      assert.throws(() => toSql('orders', new Query().where('toString', '=', 1)), /unmapped field/)
      assert.throws(() => toSql('orders', new Query().where('status', '= $1 OR 1=1 --', 1)), /unknown operator/)
    },
  },
  {
    has: 'new Query<Ticket>()',
    get: ['rows'],
    proves: 'only the filled boxes add a criterion, and the limit is capped',
    stubs() {
      const calls = []
      class Query {
        where(...c) { calls.push(c) }
        limit(n) { calls.push(['limit', n]) }
      }
      return { calls, Query, form: { status: 'open', from: '2026-01-01', limit: 900 }, tickets: { find: async () => ['t1'] } }
    },
    run({ rows }, { assert, stubs }) {
      assert.deepEqual(rows, ['t1'])
      assert.deepEqual(stubs.calls, [['status', '=', 'open'], ['createdAt', '>=', '2026-01-01'], ['limit', 200]])
    },
  },
]
