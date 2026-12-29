/** The task the peer holds, in the shape of A2A v1.0. */
const inState = (state, more = {}) => ({ id: 't-17', status: { state: `TASK_STATE_${state}`, message: `about ${state}` }, ...more })

/**
 * A peer that answers SendMessage from `sends` and GetTask from `gets`, in order; the last answer repeats.
 * An Error in a list is thrown. The clock moves only when the sketch sleeps.
 */
function world({ sends = [], gets = [], cancel = () => inState('CANCELED') }) {
  const log = { calls: [], asked: [], granted: [], rejected: [], saved: [] }
  const clock = { now: 0 }
  const next = (list) => {
    const answer = list.length > 1 ? list.shift() : list[0]
    if (answer instanceof Error) throw answer
    return answer
  }
  const card = {
    version: '3',
    skills: [{ id: 'translate-legal' }],
    supportedInterfaces: [{ protocolBinding: 'JSONRPC', url: 'https://peer/rpc' }],
    securitySchemes: {},
  }
  return {
    log,
    domain: 'peer',
    brief: 'translate',
    POLL_MS: 1_000,
    TASK_TIMEOUT_MS: 10_000,
    Date: { now: () => clock.now },
    sleep: async (ms) => (clock.now += ms),
    fetch: async () => ({ json: async () => card }),
    credentialsFor: async () => 'token',
    saveTask: async (...a) => log.saved.push(a),
    askTheUser: async (m) => (log.asked.push(m), 'Acme'),
    grantAccess: async (m) => log.granted.push(m),
    reject: (task) => (log.rejected.push(task.id), 'rejected'),
    rpc: async (_url, method, params) => {
      log.calls.push([method, params])
      if (method === 'SendMessage') return next(sends)
      if (method === 'GetTask') return next(gets)
      return cancel()
    },
  }
}

const has = 'supportedInterfaces.find'
const down = () => new Error('connect ETIMEDOUT')
const done = () => inState('COMPLETED', { artifacts: ['file'] })

export default [
  {
    has,
    proves: 'a direct message answer is returned, not lost',
    stubs: () => world({ sends: [{ message: { parts: [{ text: 'short answer' }] } }] }),
    run(result, { assert, stubs }) {
      assert.deepEqual(result, [{ text: 'short answer' }])
      assert.deepEqual(stubs.log.saved, [])
    },
  },
  {
    has,
    proves: 'a task that waits for authorization asks for it once in each pause, then continues',
    stubs: () =>
      world({
        sends: [{ task: inState('WORKING') }],
        gets: [inState('AUTH_REQUIRED'), inState('AUTH_REQUIRED'), inState('WORKING'), inState('AUTH_REQUIRED'), done()],
      }),
    run(result, { assert, stubs }) {
      assert.deepEqual(result, ['file'])
      assert.equal(stubs.log.granted.length, 2)
    },
  },
  {
    has,
    proves: 'the task is closed on this side when the peer dies and even the cancel fails',
    stubs: () =>
      world({
        sends: [{ task: inState('WORKING') }],
        gets: [down()],
        cancel: () => {
          throw down()
        },
      }),
    run(result, { assert, stubs }) {
      assert.equal(result, 'rejected')
      assert.deepEqual(stubs.log.rejected, ['t-17'])
      assert.equal(stubs.log.calls.at(-1)[0], 'CancelTask')
    },
  },
  {
    has,
    proves: 'one failed poll does not end the task',
    stubs: () => world({ sends: [{ task: inState('WORKING') }], gets: [down(), done()] }),
    run: (result, { assert }) => assert.deepEqual(result, ['file']),
  },
  {
    has,
    proves: 'an answer goes to the same task, also when the peer confirms it with a message',
    stubs: () =>
      world({ sends: [{ task: inState('INPUT_REQUIRED') }, { message: { parts: [] } }], gets: [done()] }),
    run(result, { assert, stubs }) {
      assert.deepEqual(result, ['file'])
      assert.equal(stubs.log.asked.length, 1)
      assert.equal(stubs.log.calls[1][1].message.taskId, 't-17')
    },
  },
  {
    has,
    proves: 'an answer that does not reach the peer does not end the task: the user is asked again',
    stubs: () =>
      world({
        sends: [{ task: inState('INPUT_REQUIRED') }, down(), { task: inState('WORKING') }],
        gets: [inState('INPUT_REQUIRED'), done()],
      }),
    run(result, { assert, stubs }) {
      assert.deepEqual(result, ['file'])
      assert.equal(stubs.log.asked.length, 2)
    },
  },
  {
    has,
    proves: 'a second pause for authorization, right after an answer from the user, is granted too',
    stubs: () => world({
      sends: [{ task: inState('AUTH_REQUIRED') }, { task: inState('AUTH_REQUIRED') }],
      gets: [inState('INPUT_REQUIRED'), done()],
    }),
    run(result, { assert, stubs }) {
      assert.equal(stubs.log.granted.length, 2)
      assert.deepEqual(result, ['file'])
    },
  },
]
