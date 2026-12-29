import path from 'node:path'

// The rule the sketch states in its comment: the file name gives the route and the table, the module may override.
const infer = (file, cfg) => {
  const name = path.basename(file, '.ts')
  return { route: `/${name}`, table: cfg.table ?? name, handler: cfg.handler }
}

export default [
  {
    has: 'const routes = { "/orders": "orders" };',
    proves: 'under the rule its comment states, one file gives the same route, handler and table as the three entries, and the override departs in the table only',
    get: ['routes', 'handlers', 'tables'],
    stubs() {
      const files = []
      return { files, ordersHandler: () => 'orders', defineResource: cfg => { files.push(cfg); return cfg } }
    },
    run({ routes, handlers, tables }, { assert, stubs }) {
      const [[route, name], ...rest] = Object.entries(routes)
      assert.equal(rest.length, 0)
      const byHand = { route, table: tables[name], handler: handlers[name] }
      const [plain, legacy, ...more] = stubs.files
      assert.equal(more.length, 0)
      assert.deepEqual(infer('orders.ts', plain), byHand)
      assert.deepEqual(infer('orders.ts', legacy), { ...byHand, table: 'tbl_ord' })
      assert.deepEqual(Object.keys(legacy).filter(k => !(k in plain)), ['table'], 'the exception is one setting')
    },
  },
]
