export default [
  {
    has: 'class ObjectPool',
    proves: 'a clean object is reused, a failed reset closes the object before its slot is free, and open objects never pass max',
    get: ['ObjectPool'],
    run({ ObjectPool }, { assert }) {
      let made = 0
      let open = 0
      let peak = 0
      const pool = new ObjectPool({
        create: () => {
          made += 1
          open += 1
          peak = Math.max(peak, open)
          return { id: made, dirty: false, broken: false }
        },
        reset: (obj) => {
          if (obj.broken) throw new Error('reset failed')
          obj.dirty = false
        },
        destroy: () => {
          open -= 1
        },
        max: 1,
      })
      const first = pool.acquire()
      assert.throws(() => pool.acquire(), /pool exhausted/)
      first.dirty = true
      pool.release(first)
      const again = pool.acquire()
      assert.equal(again, first)
      assert.equal(again.dirty, false)
      again.broken = true
      pool.release(again)
      assert.equal(open, 0)
      assert.equal(pool.use((obj) => obj.id), 2)
      assert.throws(
        () =>
          pool.use(() => {
            throw new Error('work failed')
          }),
        /work failed/,
      )
      assert.equal(pool.acquire().id, 2)
      assert.equal(peak, 1)
    },
  },
]
