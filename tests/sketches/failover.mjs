/** `answers` is what each ping returns: a log position, or null for a miss; the last one repeats. */
function world({ answers, standbyAt = 1_000, fenced = true }) {
  const log = []
  const next = () => (answers.length > 1 ? answers.shift() : answers[0])
  return {
    log,
    MAX_LAG_BYTES: 100,
    sleep: async () => {},
    alert: (m) => log.push(`alert: ${m}`),
    primary: { ping: async () => (log.push('ping'), next()) },
    standby: { logPosition: async () => { if (standbyAt === null) throw new Error('standby down'); return standbyAt }, promote: async () => log.push('promote') },
    fence: { isolate: async () => (log.push('fence'), fenced) },
    router: { pointTo: async () => log.push('repoint') },
  }
}
const run = async ({ watch }, { stubs }) => {
  await watch(stubs.primary, stubs.standby, stubs.fence, stubs.router)
  return stubs.log
}
const base = { has: 'async function watch', get: ['watch'] }

export default [
  {
    ...base,
    proves: 'one lost probe does not count, and after three in a row the order is fence, promote, repoint',
    stubs: () => world({ answers: [1_000, null, null, 1_050, null] }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.deepEqual(log, [...Array(7).fill('ping'), 'fence', 'promote', 'repoint'])
    },
  },
  {
    ...base,
    proves: 'without a confirmed fence nothing is promoted',
    stubs: () => world({ answers: [1_000, null], fenced: false }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.ok(!log.includes('promote') && !log.includes('repoint'))
      tools.assert.match(log.at(-1), /fence not confirmed/)
    },
  },
  {
    ...base,
    proves: 'the lag is measured against the last position the primary reported',
    stubs: () => world({ answers: [1_000, 1_101, null] }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.ok(!log.includes('promote'))
      tools.assert.match(log.at(-1), /lag unknown or too large/)
    },
  },
  {
    ...base,
    proves: 'a primary at log position zero is alive, and a lag at the limit still promotes',
    stubs: () => world({ answers: [0, 0, 0, 0, 1_100, null] }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.deepEqual(log.slice(-3), ['fence', 'promote', 'repoint'])
      tools.assert.equal(log.filter((l) => l === 'ping').length, 8)
    },
  },
  {
    ...base,
    proves: 'a primary that never answered leaves the lag unknown, so promotion is refused',
    stubs: () => world({ answers: [null] }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.ok(!log.includes('promote'))
      tools.assert.match(log.at(-1), /lag unknown/)
    },
  },
  {
    ...base,
    proves: 'a standby that does not answer is refused with an alert, not a crash',
    stubs: () => world({ answers: [1_000, null], standbyAt: null }),
    async run(names, tools) {
      const log = await run(names, tools)
      tools.assert.ok(!log.includes('promote'))
      tools.assert.match(log.at(-1), /lag unknown/)
    },
  },
]
