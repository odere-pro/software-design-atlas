import { setTimeout as sleep } from 'node:timers/promises'

export default [
  {
    has: 'class LeakyBucket',
    proves: 'a burst leaves one call per tick, a full bucket refuses, a stale entry is skipped, and stop() leaves no caller waiting',
    get: ['LeakyBucket', 'bucket', 'callPartner'],
    stubs: () => ({ fetch: async url => url }),
    async run({ LeakyBucket, bucket, callPartner }, { assert }) {
      try {
        assert.equal(await callPartner(), 'https://partner.example/api')
      } finally {
        bucket.stop()
      }

      // 5 calls at once, room for 3, one release every 50 ms.
      const b = new LeakyBucket(3, 20, 1000)
      const start = Date.now()
      const left = []
      const all = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => b.submit().then(() => left.push([i, Date.now() - start]))))
      b.stop()
      assert.deepEqual(all.map(r => r.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected'])
      assert.match(all[3].reason.message, /bucket full/)
      assert.deepEqual(left.map(([i]) => i), [0, 1, 2])
      assert.ok(left[2][1] >= 120, `the third call left after ${left[2][1]} ms`)

      // An empty start, then stop(): waiting calls and later calls both settle.
      const c = new LeakyBucket(3, 1, 5000)
      const waiting = [c.submit(), c.submit()].map(p => assert.rejects(p, /bucket stopped/))
      c.stop()
      await Promise.all(waiting)
      await assert.rejects(c.submit(), /bucket stopped/)
      c.stop()

      // An entry older than the limit is rejected at the tick, not released.
      const d = new LeakyBucket(3, 10, 20)
      const old = assert.rejects(d.submit(), /waited too long/)
      await sleep(95)
      await old
      d.stop()
    },
  },
]
