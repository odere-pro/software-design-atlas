/** Hand-made clock: ages are seconds before `now`, and every time is in milliseconds. */
const at = (now, age) => ({ id: `j${now - age}`, enqueuedAt: (now - age) * 1000 })

/**
 * A first-in, first-out queue in memory. `receive` leases the oldest job that nobody holds, `ack` removes it, and
 * `release` or `expire` gives it back in its old place. How a real broker orders a returned message is not tested.
 */
function queue(jobs = []) {
  const rows = jobs.map((job) => ({ job, held: false }))
  const q = {
    sendFails: false,
    async receive() {
      const row = rows.find((r) => !r.held)
      if (!row) return null
      row.held = true
      return {
        ...row.job,
        job: row.job,
        async ack() { rows.splice(rows.indexOf(row), 1) },
        async release() { row.held = false },
      }
    },
    async send(job) {
      if (q.sendFails) throw new Error('broker down')
      rows.push({ job: { id: job.id, enqueuedAt: job.enqueuedAt }, held: false })
    },
    expire() { for (const r of rows) r.held = false },
    waiting: () => rows.filter((r) => !r.held).map((r) => r.job.id),
    all: () => rows.map((r) => r.job.id),
  }
  return q
}

const has = 'async function promoteAged'
const get = ['drainOnce', 'promoteAged']

export default [
  {
    has,
    get,
    proves: 'each job is promoted on the first pass after it reaches the threshold, and a pass keeps the order of the low queue',
    async run({ promoteAged }, { assert }) {
      const low = queue([at(100, 50), at(100, 40), at(100, 30)])
      const high = queue()
      const order = low.waiting()
      assert.equal(await promoteAged(low, high, 100_000), 0)
      assert.deepEqual(low.waiting(), order)
      assert.equal(await promoteAged(low, high, 111_000), 1)
      assert.deepEqual(high.waiting(), ['j50'])
      assert.deepEqual(low.waiting(), ['j60', 'j70'])
    },
  },
  {
    has,
    get,
    proves: 'with a job a second arriving and a pass every 5 s, no job waits in low for longer than the threshold and one interval',
    async run({ promoteAged }, { assert }) {
      const low = queue()
      const high = queue()
      const seen = new Set()
      let worst = 0
      for (let s = 0; s <= 600; s++) {
        await low.send(at(s, 0))
        if (s % 5) continue
        await promoteAged(low, high, s * 1000)
        for (const id of high.waiting()) if (!seen.has(id)) { seen.add(id); worst = Math.max(worst, s - Number(id.slice(1))) }
      }
      assert.ok(seen.size > 500, `${seen.size} promoted`)
      assert.ok(worst <= 65, `a job waited ${worst} s`)
    },
  },
  {
    has,
    get,
    proves: 'a send that fails, or a crash before the ack, loses no job',
    async run({ promoteAged }, { assert }) {
      const low = queue([at(100, 90)])
      const high = queue()
      high.sendFails = true
      await assert.rejects(promoteAged(low, high, 100_000))
      low.expire()
      assert.deepEqual(low.waiting(), ['j10'])
      high.sendFails = false
      assert.equal(await promoteAged(low, high, 100_000), 1)
      assert.deepEqual([low.all(), high.waiting()], [[], ['j10']])
    },
  },
  {
    has,
    get,
    proves: 'the pool takes high before low, low when high is empty, and nothing when both are',
    async run({ drainOnce }, { assert }) {
      const high = queue([at(100, 1)])
      const low = queue([at(100, 50)])
      const id = async () => (await drainOnce(high, low))?.id
      assert.deepEqual([await id(), await id(), await id()], ['j99', 'j50', undefined])
    },
  },
  {
    has: 'function next(now: number)',
    get: ['next'],
    proves: 'a job that waited over 60 s goes first, then high, then low, and an empty pool gets nothing',
    stubs: () => ({
      high: [at(100, 1)],
      low: [at(100, 61), at(100, 20)],
      take: (q, job) => q.splice(q.indexOf(job), 1)[0],
    }),
    run({ next }, { assert }) {
      const ids = [1, 2, 3, 4].map(() => next(100_000)?.id)
      assert.deepEqual(ids, ['j39', 'j99', 'j80', undefined])
    },
  },
]
