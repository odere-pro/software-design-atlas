const at = (path, headers = {}) => ({ url: path, headers: { host: 'api.example.com', ...headers } })

export default [
  {
    has: 'function resolve(req',
    proves: 'path, host and header each pick their service, and the version rule wins over the plain path rule below it',
    get: ['resolve'],
    stubs: () => ({}),
    run({ resolve }, { assert }) {
      assert.equal(resolve(at('/orders/42')), 'http://orders.internal')
      assert.equal(resolve(at('/orders?page=2')), 'http://orders.internal')
      assert.equal(resolve(at('/orders/42', { 'x-api-version': '2' })), 'http://orders-v2.internal')
      assert.equal(resolve(at('/invoices', { host: 'billing.api.example.com' })), 'http://billing.internal')
    },
  },
  {
    has: 'function resolve(req',
    proves: 'a prefix matches whole path segments only, and a request that no rule matches gets no upstream',
    get: ['resolve', 'under'],
    stubs: () => ({}),
    run({ resolve, under }, { assert }) {
      for (const path of ['/orders-export', '/ordersarchive/1', '/', '/other/orders']) assert.equal(resolve(at(path)), undefined, path)
      assert.ok(under('/orders', '/orders') && under('/orders/', '/orders') && !under('/orders-export', '/orders'))
    },
  },
  {
    has: 'const cases = [',
    proves: 'the rule test passes with the narrow rule first and fails with the broad rule first',
    get: ['cases'],
    stubs: () => ({ assert: { equal() {} }, router: { match: () => ({}) } }),
    run({ cases }, { assert }) {
      const narrow = { prefix: '/billing/export/', upstream: 'export' }
      const broad = { prefix: '/billing/', upstream: 'billing' }
      const wrong = rules => cases.filter(c => rules.find(r => c.path.startsWith(r.prefix)).upstream !== c.upstream)
      assert.equal(wrong([narrow, broad]).length, 0)
      assert.deepEqual(wrong([broad, narrow]).map(c => c.path), ['/billing/export/123'])
    },
  },
]
