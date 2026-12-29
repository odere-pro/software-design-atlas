import { DatabaseSync } from 'node:sqlite'

export default [
  {
    has: 'async function release(',
    proves: 'a bad bake points the router back at the old copy, and drains the new one before it is destroyed',
    get: ['release'],
    stubs() {
      const log = []
      const step = name => async (...a) => { log.push([name, a[0]]) }
      return {
        log,
        router: { activeTarget: async () => 'old', pointTo: step('point'), drain: step('drain') },
        provision: async v => v, smokeTest: step('smoke'), warmUp: step('warm'),
        connectionsClosed: step('closed'), destroy: step('destroy'),
        bake: async () => bakes.pass,
      }
    },
    async run({ release }, { assert, stubs }) {
      bakes.pass = false
      await release('new')
      assert.deepEqual(stubs.log.slice(2), [['point', 'new'], ['drain', 'old'], ['point', 'old'], ['drain', 'new'], ['destroy', 'new']])
      stubs.log.length = 0
      bakes.pass = true
      await release('new')
      assert.deepEqual(stubs.log.map(([s]) => s), ['smoke', 'warm', 'point', 'drain', 'closed', 'destroy'])
      assert.deepEqual(stubs.log.at(-1), ['destroy', 'old'])
    },
  },
  {
    has: 'function writeCustomer(',
    proves: 'the calls it prints, in their order, lose no row and never show a live version a wrong value',
    get: ['writeCustomer'],
    stubs() {
      const calls = []
      const record = name => async (...a) => { calls.push([name, ...a]) }
      return { calls, db: { addColumn: record('addColumn'), execute: record('execute'), dropColumn: record('dropColumn') } }
    },
    /**
     * The page's calls run against a real table, in the order the page makes them, with traffic between them.
     * Which releases are live between two calls is this case's own model: the page says it in comments only.
     */
    run({ writeCustomer }, { assert, stubs: { calls } }) {
      const d = new DatabaseSync(':memory:')
      d.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id TEXT)')
      const truth = Array.from({ length: 300 }, (_, i) => `c${i}`)
      truth.forEach((v, id) => d.prepare('INSERT INTO orders VALUES (?, ?)').run(id, v))
      const row = id => d.prepare('SELECT * FROM orders WHERE id = ?').get(id)
      const N = { name: 'N', reads: 'customer_id', write: (r, v) => { r.customer_id = v } }
      const N1 = { name: 'N+1', reads: 'customer_id', write: writeCustomer }
      const N2 = { name: 'N+2', reads: 'customer_ref', write: writeCustomer }
      const N3 = { name: 'N+3', reads: 'customer_ref', write: (r, v) => { r.customer_ref = v } }
      let seed = 7
      const rnd = k => (seed = (seed * 48271) % 2147483647) % k
      const traffic = (...live) => {
        for (let k = 0; k < 900; k++) {
          const id = rnd(truth.length), v = live[rnd(live.length)], r = row(id)
          if (rnd(5) > 0) { assert.equal(r[v.reads], truth[id], `release ${v.name} reads a wrong value in row ${id}`); continue }
          truth[id] = `v${seed}`
          v.write(r, truth[id])
          const { id: _, ...cols } = r
          d.prepare(`UPDATE orders SET ${Object.keys(cols).map(c => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(cols), id)
        }
      }
      const run = {
        addColumn: (table, col, { nullable } = {}) => d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} TEXT ${nullable ? '' : 'NOT NULL'}`),
        execute: sql => d.exec(sql),
        dropColumn: (table, col) => {
          for (const live of [[N1, N2], [N2, N3], [N3]]) traffic(...live)
          d.exec(`ALTER TABLE ${table} DROP COLUMN ${col}`)
        },
      }
      for (const [name, ...a] of calls) {
        run[name](...a)
        if (name === 'addColumn') for (const live of [[N], [N, N1], [N1]]) traffic(...live)
      }
      assert.deepEqual(Object.keys(row(0)), ['id', 'customer_ref'], 'the old column is gone and the new one stays')
      traffic(N3)
      assert.equal(truth.filter((v, id) => row(id).customer_ref !== v).length, 0, 'rows lost by the migration')
    },
  },
]
const bakes = { pass: false }
