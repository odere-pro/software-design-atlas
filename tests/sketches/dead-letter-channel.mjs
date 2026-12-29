/**
 * A store in memory. `crash` ends a run where it stands: the promise rejects with it, and no more of the
 * worker's code counts, as after a killed process. `db.tx` puts every table back when its callback throws.
 */
const CRASH = new Error('process killed')

function stubs() {
  const s = { row: { status: 'pending', attempts: 0 }, flow: 'live', outbox: [], alerts: [] }
  const fault = { handle: null, transition: null }
  let dead = false, counted = false
  const live = () => { if (dead) throw CRASH }
  const crash = () => { dead = true; throw CRASH }
  return {
    s, fault, crash,
    revive() { dead = false; if (s.row.status === 'running') s.row.status = 'pending' }, // the lease ran out
    async handle() { await fault.handle?.() },
    tasks: {
      async start() {
        live()
        if (s.row.status !== 'pending') return null
        s.row.status = 'running'
        counted = true
        return ++s.row.attempts
      },
      async complete() { live(); s.row.status = 'done' },
      async park(...a) { live(); s.row.status = 'dead'; s.row.reason = a.at(-1).reason },
      async retryLater() { live(); s.row.status = 'pending'; if (!counted) s.row.attempts++ }, // without start(), the count is here
    },
    flows: { async transition(...a) { live(); if (fault.transition) await fault.transition(); s.flow = a.at(-1) } },
    alerts: { async operator(m) { live(); s.alerts.push(m) } },
    outbox: { async append(...a) { live(); s.outbox.push(a.at(-1).type) } },
    db: {
      async tx(fn) {
        const old = structuredClone(s)
        try { return await fn({}) } catch (e) { Object.assign(s, old); throw e }
      },
    },
  }
}

const has = 'const MAX_ATTEMPTS = 5;'
const get = ['runTask']
const task = (type = 'verify_id') => ({ id: 't1', flowId: 'f1', type, attempts: 0 })

/** Deliver until the task stops being pending, at most `max` times. Returns the count of runs of the handler. */
async function drain(runTask, x, t, max = 20) {
  for (let i = 0; i < max && ['pending', 'running'].includes(x.s.row.status); i++) {
    x.revive()
    await runTask({ ...t, attempts: x.s.row.attempts }).catch(() => {})
  }
}

export default [
  {
    has, get, stubs,
    proves: 'a task that kills its worker each time is parked after five attempts',
    async run({ runTask }, { assert, stubs: x }) {
      let runs = 0
      x.fault.handle = () => { runs++; x.crash() }
      await drain(runTask, x, task())
      assert.equal(x.s.row.status, 'dead')
      assert.equal(runs, 5)
      assert.equal(x.s.flow, 'dead')
    },
  },
  {
    has, get, stubs,
    proves: 'a crash between the park and the flow change leaves no parked task on a live flow',
    async run({ runTask }, { assert, stubs: x }) {
      x.fault.handle = () => { throw new Error('bad document') }
      x.fault.transition = () => { x.fault.transition = null; x.crash() }
      await drain(runTask, x, task())
      assert.equal(x.s.row.status, 'dead')
      assert.equal(x.s.flow, 'dead')
      assert.deepEqual(x.s.outbox, ['operator.alert', 'verification.failed'])
    },
  },
  {
    has, get, stubs,
    proves: 'a failing task runs five times, keeps its reason, and a failed webhook queues no webhook',
    async run({ runTask }, { assert, stubs: x }) {
      let runs = 0
      x.fault.handle = () => { runs++; throw new Error('endpoint gone') }
      await drain(runTask, x, task('deliver_webhook'))
      assert.equal(runs, 5)
      assert.match(x.s.row.reason, /endpoint gone/)
      assert.deepEqual(x.s.outbox, ['operator.alert'])
      await runTask(task('deliver_webhook')) // a late second delivery
      assert.equal(runs, 5)
      assert.equal(x.s.outbox.length, 1)
    },
  },
  {
    has, get, stubs,
    proves: 'a task that recovers on its second attempt completes and parks nothing',
    async run({ runTask }, { assert, stubs: x }) {
      x.fault.handle = () => { x.fault.handle = null; throw new Error('timeout') }
      await drain(runTask, x, task())
      assert.equal(x.s.row.status, 'done')
      assert.equal(x.s.flow, 'live')
      assert.deepEqual(x.s.outbox, [])
    },
  },
]
