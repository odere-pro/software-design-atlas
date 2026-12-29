const day = (peak, base, peakHour) => Array.from({ length: 24 }, (_, h) => (h === peakHour ? peak : base))
const idle = day(0, 0, 0)
const cpuTask = (task, peakHour, over = {}) => ({
  task, scaleProfile: 'bursty', bottleneck: 'cpu', peakHour, meanUtilisation: 0.08, needsOwnUnit: false,
  load: { cpu: day(0.4, 0.07, peakHour), memory: idle, io: idle }, ...over,
})
const names = units => units.map(u => u.map(p => p.task))

export default [
  {
    has: 'function groupIntoUnits',
    proves: 'a shared unit stays under its load and task limits, and holds no critical, sensitive or busy task',
    get: ['groupIntoUnits'],
    run({ groupIntoUnits }, { assert }) {
      assert.deepEqual(groupIntoUnits([]), [])
      const thirty = Array.from({ length: 30 }, (_, i) => cpuTask(`t${i}`, i % 5))
      assert.deepEqual(groupIntoUnits(thirty).map(u => u.length), [5, 5, 5, 5, 5, 5])

      const flat = Array.from({ length: 24 }, (_, h) =>
        cpuTask(`f${h}`, h, { meanUtilisation: 0.2, load: { cpu: day(0.2, 0.2, h), memory: idle, io: idle } }))
      for (const unit of groupIntoUnits(flat)) {
        const sum = unit.reduce((n, p) => n + p.load.cpu[0], 0)
        assert.ok(sum <= 0.8, `a unit is ${Math.round(sum * 100)}% loaded`)
      }

      const memory = cpuTask('report', 3, { bottleneck: 'memory', load: { cpu: idle, memory: day(0.6, 0.05, 3), io: idle } })
      const heavyCpu = cpuTask('thumbs', 3, { load: { cpu: day(0.6, 0.05, 3), memory: idle, io: idle } })
      assert.deepEqual(names(groupIntoUnits([heavyCpu, memory])), [['thumbs', 'report']])
      assert.equal(groupIntoUnits([cpuTask('a', 3), cpuTask('b', 3)]).length, 2)
      assert.equal(groupIntoUnits([cpuTask('a', 3), cpuTask('poller', 9, { scaleProfile: 'rare' })]).length, 2)
      assert.deepEqual(names(groupIntoUnits([
        cpuTask('a', 1), cpuTask('card-data', 2, { needsOwnUnit: true }), cpuTask('busy', 3, { meanUtilisation: 0.6 }),
      ])), [['a']])
    },
  },
]
