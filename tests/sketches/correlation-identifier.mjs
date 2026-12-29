/** Stand-ins that write down what leaves the process. */
function world() {
  const log = { published: [], sent: [], delivered: [], warned: [] }
  return {
    log,
    crypto: globalThis.crypto,
    orphanedReplies: 0,
    queue: { publish: (m) => void log.published.push(m) },
  }
}

const shared = 'orphanedReplies++'
const client = 'class CorrelatingVendorClient'

/** The last lines of the client sketch run on load, against a vendor that answers `passed`. */
const answering = (passed) => () => {
  const w = world()
  return {
    ...w,
    flowId: 'f1',
    personaId: 'p1',
    documentKey: 'd1',
    clientUrl: 'https://client',
    vendorClient: { request: async (flowId) => ({ callId: 'c0', flowId, passed }) },
    idVendor: { send: (m) => void w.log.sent.push(m) },
    log: { info() {}, warn: (m) => void w.log.warned.push(m) },
    webhook: { deliver: async (_url, m) => void w.log.delivered.push(m) },
    seen: w.log,
  }
}

export default [
  {
    has: shared,
    proves: 'replies in any order reach their own request, and the headers of the caller survive',
    get: ['send', 'onReply', 'pending'],
    stubs: world,
    async run({ send, onReply, pending }, { assert, stubs }) {
      const a = send({ body: 'hotel', headers: { traceparent: 't1' } })
      const b = send({ body: 'flight' })
      const [first, second] = stubs.log.published
      assert.equal(first.headers.traceparent, 't1')
      onReply({ headers: second.headers, price: 2 })
      onReply({ headers: first.headers, price: 1 })
      assert.equal((await a).price, 1)
      assert.equal((await b).price, 2)
      assert.equal(pending.size, 0)
      onReply({ headers: first.headers, price: 9 })
    },
  },
  {
    has: client,
    proves: 'a verification that the vendor rejects is never delivered as verified',
    get: ['CorrelatingVendorClient'],
    stubs: answering(false),
    run: (_names, { assert, stubs }) =>
      assert.deepEqual(stubs.seen.delivered, [{ flowId: 'f1', state: 'id_rejected' }]),
  },
  {
    has: client,
    proves: 'callbacks in any order reach their own call, and a second callback is counted, not resolved',
    get: ['CorrelatingVendorClient'],
    stubs: answering(true),
    async run({ CorrelatingVendorClient }, { assert, stubs }) {
      assert.deepEqual(stubs.seen.delivered, [{ flowId: 'f1', state: 'id_verified' }])
      const vendor = new CorrelatingVendorClient()
      const a = vendor.request('f1', {})
      const b = vendor.request('f1', {})
      const [first, second] = stubs.seen.sent
      vendor.onCallback({ ...second, passed: false })
      vendor.onCallback({ ...first, passed: true })
      assert.equal((await a).passed, true)
      assert.equal((await b).passed, false)
      vendor.onCallback({ ...first, passed: true })
      assert.equal(stubs.seen.warned.length, 1)
    },
  },
]
