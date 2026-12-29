const sketch = { has: 'class StickyBalancer', get: ['StickyBalancer'] }
const pool = () => ['a', 'b', 'c'].map(id => ({ id, healthy: true }))

export default [
  {
    ...sketch,
    proves: 'a client with a pin goes back to its instance, and new clients are spread',
    run({ StickyBalancer }, { assert }) {
      const lb = new StickyBalancer(pool())
      assert.deepEqual([1, 2, 3, 4].map(() => lb.route({}).instance.id), ['a', 'b', 'c', 'a'])
      for (let i = 0; i < 3; i++) assert.equal(lb.route({ srv_id: 'c' }).instance.id, 'c')
    },
  },
  {
    ...sketch,
    proves: 'the pin has a duration, and each response renews it',
    run({ StickyBalancer }, { assert }) {
      const lb = new StickyBalancer(pool())
      for (const cookies of [{}, { srv_id: 'b' }]) {
        const { instance, setCookie } = lb.route(cookies)
        assert.match(String(setCookie), new RegExp(`^srv_id=${instance.id}; Max-Age=1800;`))
      }
    },
  },
  {
    ...sketch,
    proves: 'a pin to a dead or unknown instance moves to a healthy one, and no healthy instance is an error',
    run({ StickyBalancer }, { assert }) {
      const instances = pool()
      const lb = new StickyBalancer(instances)
      instances[0].healthy = false
      for (const srv_id of ['a', 'made-up']) {
        const { instance, setCookie } = lb.route({ srv_id })
        assert.ok(instance.healthy)
        assert.ok(setCookie.startsWith(`srv_id=${instance.id};`))
      }
      for (const i of instances) i.healthy = false
      assert.throws(() => lb.route({ srv_id: 'b' }), /no healthy instances/)
      assert.throws(() => new StickyBalancer([]).route({}), /no healthy instances/)
    },
  },
]
