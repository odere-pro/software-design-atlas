/** A dynamic import settles as this module does: `then` stands in for a load that hangs or fails. */
const sketch = (cart, { budget = 20, seen = [] } = {}) => ({
  has: 'new ModuleFederationPlugin(',
  get: ['Cart'],
  stubs: () => ({ cartLoadBudgetMs: budget }),
  modules: {
    '@module-federation/enhanced/webpack': { ModuleFederationPlugin: class { constructor(o) { seen.push(o) } } },
    'cart/Cart': { __esModule: true, ...cart },
  },
})
const plugins = []
const loaded = { default: () => 'the cart' }

export default [
  {
    ...sketch(loaded),
    proves: 'a slice that arrives in time is the one the shell gets',
    run: ({ Cart }, { assert }) => assert.equal(Cart(), 'the cart'),
  },
  {
    ...sketch({ then: () => {} }),
    proves: 'a remoteEntry.js that hangs ends in the fallback, not in a hung page',
    run: ({ Cart }, { assert }) => assert.equal(Cart(), 'Cart unavailable'),
  },
  {
    ...sketch({ then: (_, fail) => fail(new Error('chunk not found')) }, { budget: 600 }),
    proves: 'a slice that fails to load ends in the fallback',
    run: ({ Cart }, { assert }) => assert.equal(Cart(), 'Cart unavailable'),
  },
  {
    ...sketch({ then: ok => setTimeout(() => ok(loaded), 60) }),
    proves: 'a slice that arrives after the budget does not replace the fallback',
    async run({ Cart }, { assert }) {
      await new Promise(done => setTimeout(done, 80))
      assert.equal(Cart(), 'Cart unavailable')
    },
  },
  {
    ...sketch(loaded, { seen: plugins }),
    proves: 'host and remote share one copy of React under the same range, and the names match',
    run(_, { assert }) {
      const [host, remote] = plugins
      assert.deepEqual(host.shared, remote.shared)
      assert.equal(host.shared.react.singleton, true)
      assert.ok(host.remotes.cart.startsWith(`${remote.name}@`))
      assert.ok(host.remotes.cart.endsWith(remote.filename))
    },
  },
]
