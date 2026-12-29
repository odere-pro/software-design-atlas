/** A host that keeps each handler, stages that follow the comments of the sketch, and a log of what ran. */
const world = () => {
  const log = []
  const handlers = {}
  const app = { route: (method, route, handler) => { handlers[`${method} ${route}`] = handler } }
  const authz = async (ctx, next) => {
    if (!ctx.user.may.includes(ctx.endpoint.permission)) throw new Error('forbidden')
    return next()
  }
  const validate = async (ctx, next) => {
    const problems = ctx.endpoint.problems(ctx.req)
    if (problems.length) throw new Error(problems.join())
    return next()
  }
  const txScope = async (_ctx, next) => {
    log.push('begin')
    const out = await next()
    log.push('commit')
    return out
  }
  const orders = { place: async (sku, qty) => { log.push(`place ${sku} ${qty}`); return `o${log.length}` } }
  const views = { byId: async id => ({ id }) }
  const call = async (key, http) => {
    let sent
    await handlers[key]({ params: {}, query: {}, body: undefined, user: { may: ['orders:read', 'orders:write'] }, ...http, json: body => { log.push('send'); sent = body } })
    return sent
  }
  return { app, authz, validate, txScope, orders, views, handlers, log, call }
}

export default [
  {
    has: 'function register(app: App',
    proves: 'both endpoints are registered, the id in the URL wins over query and body, and the response is sent after the commit',
    stubs: world,
    async run(_names, { assert, stubs: { handlers, call, log } }) {
      assert.deepEqual(Object.keys(handlers), ['POST /orders', 'GET /orders/:id'])
      const get = { params: { id: 'url' }, query: { id: 'query' }, body: { id: 'body' } }
      assert.deepEqual(await call('GET /orders/:id', get), { id: 'url' })
      log.length = 0
      for (const qty of [1, 2]) await call('POST /orders', { body: { sku: 'a', qty } })
      assert.deepEqual(log, ['begin', 'place a 1', 'commit', 'send', 'begin', 'place a 2', 'commit', 'send'])
    },
  },
  {
    has: 'function register(app: App',
    proves: 'the shared stages apply the permission and the rules of the endpoint they wrap, before it runs',
    stubs: world,
    async run(_names, { assert, stubs: { call, log } }) {
      const body = { sku: 'a', qty: 1 }
      await assert.rejects(call('POST /orders', { body, user: { may: ['orders:read'] } }), /forbidden/)
      for (const bad of [undefined, {}, { sku: 'a', qty: 0 }, { sku: 'a', qty: '2' }, { qty: 1 }]) {
        await assert.rejects(call('POST /orders', { body: bad }), /needs a sku/)
      }
      assert.deepEqual(log, [])
    },
  },
  {
    has: 'class CancelOrderEndpoint',
    proves: 'cancel runs with two fakes and a request object, and a failed cancel returns no time',
    get: ['CancelOrderEndpoint'],
    stubs: () => ({}),
    async run({ CancelOrderEndpoint }, { assert }) {
      const seen = []
      const clock = { now: () => new Date(0) }
      const e = new CancelOrderEndpoint({ cancel: async id => { seen.push(id) } }, clock)
      assert.deepEqual([e.problems({}).length, e.problems({ orderId: 'o1' }).length], [1, 0])
      assert.deepEqual(await e.handle({ orderId: 'o1' }), { cancelledAt: '1970-01-01T00:00:00.000Z' })
      assert.deepEqual(seen, ['o1'])
      const down = new CancelOrderEndpoint({ cancel: async () => { throw new Error('down') } }, clock)
      await assert.rejects(down.handle({ orderId: 'o1' }), /down/)
    },
  },
]
