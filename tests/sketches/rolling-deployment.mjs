export default [
  {
    has: 'async function roll(',
    proves: 'a roll keeps full capacity, halts on a batch that is never ready, and refuses a surge of 0 instead of looping forever',
    get: ['roll'],
    async run({ roll }, { assert }) {
      const fleet = (size, readyBatches = Infinity) => {
        const live = new Map(Array.from({ length: size }, (_, i) => [`old${i}`, 'v1']))
        let made = 0, batches = 0, reads = 0, min = size, max = size
        const good = new Set()
        return {
          live, stats: () => ({ min, max, batches }),
          async start(version, n) {
            batches++
            const ids = Array.from({ length: n }, () => `new${made++}`)
            for (const id of ids) { live.set(id, version); if (batches <= readyBatches) good.add(id) }
            max = Math.max(max, live.size)
            return ids
          },
          async isReady(id) { return good.has(id) },
          async drainAndStop(ids) { ids.forEach(id => live.delete(id)); min = Math.min(min, live.size) },
          // A roll that makes no progress would never yield, so the fake stops it.
          oldIds() { if (++reads > 1000) throw new Error('loop makes no progress'); return [...live].filter(([, v]) => v === 'v1').map(([id]) => id) },
        }
      }
      const ok = fleet(5)
      await roll(ok, 'v2', 2)
      assert.deepEqual([...ok.live.values()], Array(5).fill('v2'))
      assert.deepEqual(ok.stats(), { min: 5, max: 7, batches: 3 })
      await roll(ok, 'v2', 2)
      assert.equal(ok.stats().batches, 3, 'a second call on a finished fleet does nothing')

      const bad = fleet(5, 1)
      await assert.rejects(roll(bad, 'v2', 2, -1), /roll halted/)
      assert.deepEqual([...bad.live.values()].sort(), ['v1', 'v1', 'v1', 'v2', 'v2'])

      await roll(fleet(0), 'v2')
      await assert.rejects(roll(fleet(3), 'v2', 0), /surge must be at least 1/)
    },
  },
]
