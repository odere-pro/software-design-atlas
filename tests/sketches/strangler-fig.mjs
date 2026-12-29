import { setTimeout as sleep } from 'node:timers/promises'

const stubs = () => ({ userId: req => req.headers.get('x-user') })
const get = ['StranglerFacade', 'weights']
const has = 'class StranglerFacade'
const call = (path, user = 'ada', method = 'GET') =>
  new Request(`https://shop.test${path}`, { method, headers: { 'x-user': user } })
const side = name => async () => new Response(name)
const text = async p => (await p).text()

export default [
  {
    has, get, stubs,
    proves: 'one user stays on one side of a partly ramped slice, and the share of users is near the weight',
    async run({ StranglerFacade, weights }, { assert }) {
      weights.set('/api/orders', 0.5)
      const f = new StranglerFacade(side('legacy'), side('modern'))
      let modern = 0
      for (let u = 0; u < 400; u++) {
        const got = new Set()
        for (let i = 0; i < 5; i++) got.add(await text(f.handle(call('/api/orders/1', `u${u}`, i % 2 ? 'GET' : 'POST'))))
        assert.equal(got.size, 1, `user u${u} was served by both systems`)
        if (got.has('modern')) modern++
      }
      assert.ok(modern > 140 && modern < 260, `${modern} of 400 users on the new system at weight 0.5`)
    },
  },
  {
    has, get, stubs,
    proves: 'a weight of 1 sends every user to the new system, 0 sends none, and an empty map sends all to legacy',
    async run({ StranglerFacade, weights }, { assert }) {
      const f = new StranglerFacade(side('legacy'), side('modern'))
      for (const [w, want] of [[1, 'modern'], [0, 'legacy']]) {
        weights.set('/api/users', w)
        for (let u = 0; u < 50; u++) assert.equal(await text(f.handle(call('/api/users/7', `u${u}`))), want)
      }
      weights.clear()
      assert.equal(await text(f.handle(call('/api/users/7'))), 'legacy')
    },
  },
  {
    has, get, stubs,
    proves: 'a path that only shares the first letters of a migrated prefix stays on legacy',
    async run({ StranglerFacade }, { assert }) {
      const f = new StranglerFacade(side('legacy'), side('modern'))
      assert.equal(await text(f.handle(call('/api/users'))), 'modern')
      assert.equal(await text(f.handle(call('/api/users/7'))), 'modern')
      assert.equal(await text(f.handle(call('/api/users-export'))), 'legacy')
    },
  },
  {
    has, get, stubs,
    proves: 'a slow or failed read falls back to legacy, and a write is never replayed there',
    async run({ StranglerFacade }, { assert }) {
      for (const bad of [async () => { throw new Error('down') }, async () => { await sleep(60); return new Response('late') }]) {
        let legacy = 0
        const f = new StranglerFacade(async () => { legacy++; return new Response('legacy') }, bad, 15)
        assert.equal(await text(f.handle(call('/api/users/7'))), 'legacy')
        await assert.rejects(f.handle(call('/api/users/7', 'ada', 'POST')))
        assert.equal(legacy, 1, 'the write reached legacy')
      }
    },
  },
]
