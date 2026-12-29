/** The stand-in `run` records the connection and the statements; whether PostgreSQL applies the row policy is not tested. */
const has = 'const catalog = new Map<string, Placement>'
function runner() {
  const calls = []
  return { calls, run: async (dsn, stmts) => { calls.push({ dsn, stmts }); return 'rows' } }
}

export default [
  {
    has,
    proves: 'a pool query runs in one transaction after the tenant is set, a silo query goes to its own database, and an unknown tenant is refused',
    get: ['handle'],
    async run({ handle }, { assert }) {
      const { calls, run } = runner()
      assert.equal(await handle('t1', 'select 1', run), 'rows')
      await handle('t2', 'select 2', run)
      await assert.rejects(handle('t9', 'select 3', run), /unknown tenant/)
      assert.deepEqual(calls, [
        { dsn: 'postgres://shared', stmts: [['begin', []], ["select set_config('app.tenant', $1, true)", ['t1']], ['select 1', []], ['commit', []]] },
        { dsn: 'postgres://t2-db', stmts: [['begin', []], ['select 2', []], ['commit', []]] },
      ])
    },
  },
  {
    has,
    proves: 'a pool tenant over its limit is refused until the window ends, and is then served again',
    get: ['handle'],
    async run({ handle }, { assert }) {
      const { calls, run } = runner()
      const real = Date.now
      let now = 5_000
      Date.now = () => now
      try {
        for (let i = 0; i < 100; i++) await handle('t1', 'select 1', run)
        await assert.rejects(handle('t1', 'select 1', run), /over limit/)
        now += 999
        await assert.rejects(handle('t1', 'select 1', run), /over limit/)
        now += 1
        await handle('t1', 'select 1', run)
        assert.equal(calls.length, 101)
      } finally { Date.now = real }
    },
  },
]
