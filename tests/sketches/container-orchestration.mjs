/** A cluster that obeys the sketch; `boots(image)` says whether a started instance becomes ready. */
const cluster = (have, boots) => {
  let n = 0
  const c = {
    have, peak: have.length, lowest: Infinity,
    start(service, image) { c.have = [...c.have, { id: `n${++n}`, service, image, ready: false }] },
    stop(id) { c.have = c.have.filter(i => i.id !== id) },
    run(reconcile, want, passes) {
      for (let p = 0; p < passes; p++) {
        reconcile(want, c.have, c)
        c.peak = Math.max(c.peak, c.have.length)
        c.lowest = Math.min(c.lowest, c.have.filter(i => i.ready).length)
        c.have = c.have.map(i => ({ ...i, ready: i.ready || boots(i.image) }))
      }
      return c
    },
  }
  return c
}
const v1 = n => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, service: 'pay', image: 'v1', ready: true }))
const images = c => c.have.map(i => i.image).sort().join()

export default [
  {
    has: 'function reconcile',
    proves: 'one loop deploys, scales, heals and rolls back, and a version that never gets ready stalls the rollout',
    get: ['reconcile'],
    // The sketch ends in its own timer; it must not fire while a case runs.
    stubs: () => ({ setInterval: () => 0, readDeclaration: () => ({}), observeCluster: () => [], engine: {} }),
    run({ reconcile }, { assert }) {
      const want = (image, replicas = 3) => ({ service: 'pay', image, replicas })
      const good = () => true

      const bad = cluster(v1(3), image => image !== 'v2').run(reconcile, want('v2'), 100)
      assert.equal(bad.have.length, 4, `${bad.have.length} instances after 100 passes of a version that never gets ready`)
      assert.equal(bad.have.filter(i => i.ready && i.image === 'v1').length, 3)
      assert.equal(images(bad.run(reconcile, want('v1'), 10)), 'v1,v1,v1')

      assert.equal(images(cluster([], good).run(reconcile, want('v1'), 20)), 'v1,v1,v1')
      const roll = cluster(v1(3), good).run(reconcile, want('v2'), 30)
      assert.equal(images(roll), 'v2,v2,v2')
      assert.ok(roll.lowest >= 3 && roll.peak <= 4, `ready fell to ${roll.lowest}, total rose to ${roll.peak}`)

      assert.equal(images(cluster(v1(2), good).run(reconcile, want('v1'), 10)), 'v1,v1,v1')
      assert.equal(cluster(v1(5), good).run(reconcile, want('v1', 2), 10).have.length, 2)
      assert.equal(cluster(v1(3), good).run(reconcile, want('v1', 0), 10).have.length, 0)
      const other = { id: 'x', service: 'mail', image: 'v1', ready: true }
      assert.equal(cluster([other], good).run(reconcile, want('v1'), 10).have.length, 4)
    },
  },
]
