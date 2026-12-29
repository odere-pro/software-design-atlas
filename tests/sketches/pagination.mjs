import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const mac = s => createHmac('sha256', 'k').update(s).digest('base64url')
const sql = []

export default [
  {
    has: 'async function listOrders(',
    proves: 'a full walk returns every order once, newest first, and the index supplies the order',
    get: ['listOrders'],
    stubs() {
      const d = new DatabaseSync(':memory:')
      d.exec('CREATE TABLE orders (id TEXT, customer_id TEXT, created_at INTEGER, total INT); CREATE INDEX i ON orders (customer_id, created_at, id)')
      // Times 1 to 120, three orders each: the text order (9, 89, 88 …) is not the time order.
      for (let i = 0; i < 360; i++) d.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(`o${String(i).padStart(3, '0')}`, 'c1', 1 + (i % 120), i)
      // SQLite stands in for PostgreSQL: both bind a bare ORDER BY name to the output alias first.
      const toLite = q => q.replaceAll('created_at::text', 'CAST(created_at AS TEXT)').replaceAll('$2::timestamptz', 'CAST($2 AS INTEGER)').replace('($2, $3)', '(CAST($2 AS INTEGER), $3)').replace(/\$(\d)/g, '?$1')
      return {
        sign: s => `${s}.${mac(s)}`,
        verify: t => { const [s, m] = t.split('.'); if (m !== mac(s)) throw new Error('bad'); return s },
        BadRequest: class extends Error {},
        db: { async query(q, p) { const l = toLite(q); sql.push(...d.prepare(`EXPLAIN QUERY PLAN ${l}`).all(...p).map(r => r.detail)); return d.prepare(l).all(...p) } },
      }
    },
    async run({ listOrders }, { assert }) {
      const got = []
      let cursor, pages = 0
      do {
        const r = await listOrders('c1', { limit: 25, cursor })
        got.push(...r.items)
        cursor = r.next_cursor ?? undefined
        assert.equal(r.has_more, cursor !== undefined)
      } while (cursor && ++pages < 50)
      assert.equal(new Set(got.map(r => r.id)).size, 360)
      assert.equal(got.length, 360)
      const at = got.map(r => Number(r.created_at))
      assert.deepEqual(at, [...at].sort((a, b) => b - a))
      assert.ok(!sql.some(s => /TEMP B-TREE/.test(s)), 'the query sorts instead of reading the index in order')
      const first = await listOrders('c1', {})
      await assert.rejects(listOrders('c2', { cursor: first.next_cursor }), /invalid_cursor/)
      await assert.rejects(listOrders('c1', { cursor: `x${first.next_cursor}` }), /invalid_cursor/)
    },
  },
  { has: 'WHERE (created_at, id) > ($1, $2)', notRun: 'the same seek as the page\'s main sketch, which runs' },
]
