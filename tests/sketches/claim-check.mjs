/** A store, two queues and a vendor that write down what reaches them. */
function world() {
  const objects = new Map()
  const log = { sent: [], parked: [], verified: [] }
  return {
    log,
    objects,
    store: {
      put: async (bytes) => {
        const key = `k${objects.size + 1}`
        objects.set(key, bytes)
        return key
      },
      get: async (key) => objects.get(key) ?? null,
    },
    queue: { send: async (m) => void log.sent.push(m) },
    deadLetter: { send: async (m) => void log.parked.push(m) },
    idVendor: { verify: async (...a) => void log.verified.push(a.at(-1)) },
  }
}

const simple = 'async function verify(msg'
const flow = 'async function runVerify('

export default [
  {
    has: simple,
    proves: 'a stored photo is verified, and a swept one is parked, not verified',
    get: ['submit', 'verify'],
    stubs: world,
    async run({ submit, verify }, { assert, stubs }) {
      await submit('photo')
      const [msg] = stubs.log.sent
      await verify(msg)
      stubs.objects.clear()
      await verify(msg)
      assert.deepEqual(stubs.log.verified, ['photo'])
      assert.deepEqual(stubs.log.parked, [msg])
    },
  },
  {
    has: flow,
    proves: 'the next step gets the key, never the photo',
    get: ['submitIdPhoto', 'runVerify'],
    async run({ submitIdPhoto, runVerify }, { assert }) {
      const w = world()
      await submitIdPhoto('f1', 'p1', 'photo', w.store, w.queue)
      await runVerify(w.log.sent[0], w.store, w.idVendor, w.queue, w.deadLetter)
      assert.deepEqual(w.log.verified, ['photo'])
      assert.deepEqual(w.log.sent[1], { flowId: 'f1', personaId: 'p1', type: 'screen', photoKey: 'k1' })
      assert.deepEqual(w.log.parked, [])
    },
  },
  {
    has: flow,
    proves: 'a swept photo is parked: the vendor is not called and the flow does not go on',
    get: ['runVerify'],
    async run({ runVerify }, { assert }) {
      const w = world()
      const task = { flowId: 'f1', personaId: 'p1', type: 'verify', photoKey: 'gone' }
      await runVerify(task, w.store, w.idVendor, w.queue, w.deadLetter)
      assert.deepEqual(w.log.parked, [task])
      assert.deepEqual(w.log.verified, [])
      assert.deepEqual(w.log.sent, [])
    },
  },
]
