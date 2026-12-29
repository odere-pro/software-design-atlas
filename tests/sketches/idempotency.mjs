/** A shared key store: a claim keeps what the first call sent with the key. */
class KeyReused extends Error {}
class RetryLater extends Error {}
const payments = (charge) => {
  const rows = new Map()
  const seen = { charges: [], rows }
  return {
    seen,
    KeyReused,
    RetryLater,
    store: {
      async claimIfNew(key, amount) {
        const row = rows.get(key)
        if (row) return { isNew: false, ...row }
        rows.set(key, { amount })
        return { isNew: true, amount }
      },
      async release(key) { rows.delete(key) },
      async saveResult(key, result) { rows.get(key).result = result },
    },
    charge: async (amount, key) => {
      seen.charges.push({ amount, key })
      return charge ? charge(seen.charges.length) : { paid: amount }
    },
  }
}

/** One arriving callback per run of the sketch, which makes its own store and handles one. */
const callback = () => {
  const sent = []
  return {
    sent,
    req: {},
    parseCallback: () => ({ flowId: 'f1', providerRequestId: 'p1', verdict: 'clear' }),
    applyVerification: async () => ({ status: 200, body: 'ok' }),
    res: { status: code => ({ json: body => sent.push({ code, body }) }) },
  }
}

export default [
  {
    has: 'async function handle(',
    proves: 'a redelivered message is applied once, and a crash before commit leaves nothing claimed',
    get: ['handle'],
    async run({ handle }, { assert }) {
      let ids = new Set()
      let orders = []
      let fail = true
      const db = {
        async transaction(work) {
          const draft = { ids: new Set(ids), orders: [...orders] }
          await work({
            insertIgnore: async (_, { messageId }) => !draft.ids.has(messageId) && !!draft.ids.add(messageId),
            applyOrder: async o => { if (fail) throw new Error('crash'); draft.orders.push(o) },
          })
          ;({ ids, orders } = draft)
        },
      }
      let acks = 0
      const msg = { id: 'm1', order: 'o1', ack: async () => { acks++ } }
      await assert.rejects(handle(msg, db), /crash/)
      assert.equal(acks, 0)
      fail = false
      await handle(msg, db)
      await handle(msg, db)
      assert.deepEqual(orders, ['o1'])
      assert.equal(acks, 2)
    },
  },
  {
    has: 'async function pay(',
    proves: 'a repeat gets the first receipt, and one charge is made',
    get: ['pay'],
    stubs: () => payments(),
    async run({ pay }, { assert, stubs }) {
      assert.deepEqual(await pay('k', 10), { paid: 10 })
      assert.deepEqual(await pay('k', 10), { paid: 10 })
      assert.deepEqual(stubs.seen.charges, [{ amount: 10, key: 'k' }])
    },
  },
  {
    has: 'async function pay(',
    proves: 'the same key with a different amount is rejected, not answered with the old receipt',
    get: ['pay'],
    stubs: () => payments(),
    async run({ pay }, { assert, stubs }) {
      await pay('k', 10)
      await assert.rejects(pay('k', 99), KeyReused)
      assert.equal(stubs.seen.charges.length, 1)
    },
  },
  {
    has: 'async function pay(',
    proves: 'a repeat that arrives during the first attempt is told to retry later',
    get: ['pay'],
    stubs: () => payments(),
    async run({ pay }, { assert, stubs }) {
      const [first, second] = await Promise.allSettled([pay('k', 10), pay('k', 10)])
      assert.equal(first.status, 'fulfilled')
      assert.ok(second.reason instanceof RetryLater)
      assert.equal(stubs.seen.charges.length, 1)
    },
  },
  {
    has: 'async function pay(',
    proves: 'a failed charge frees the key, and the retry sends the same key downstream',
    get: ['pay'],
    stubs: () => payments(n => { if (n === 1) throw new Error('timeout'); return 'receipt' }),
    async run({ pay }, { assert, stubs }) {
      await assert.rejects(pay('k', 10), /timeout/)
      assert.equal(await pay('k', 10), 'receipt')
      assert.deepEqual(stubs.seen.charges.map(c => c.key), ['k', 'k'])
    },
  },
  {
    has: 'class IdempotencyStore',
    proves: 'concurrent and later repeats share one run, and the callback is answered',
    get: ['IdempotencyStore'],
    stubs: callback,
    async run({ IdempotencyStore }, { assert, stubs }) {
      assert.deepEqual(stubs.sent, [{ code: 200, body: 'ok' }])
      const s = new IdempotencyStore()
      let runs = 0
      const work = async () => ({ status: 200, body: ++runs })
      await Promise.all([s.execute('k', work), s.execute('k', work)])
      assert.equal((await s.execute('k', work)).body, 1)
    },
  },
  {
    has: 'class IdempotencyStore',
    proves: 'a throw or a 5xx is not kept as the answer, so a real retry runs again',
    get: ['IdempotencyStore'],
    stubs: callback,
    async run({ IdempotencyStore }, { assert }) {
      const s = new IdempotencyStore()
      await assert.rejects(s.execute('k', async () => { throw new Error('down') }), /down/)
      assert.equal((await s.execute('k', async () => ({ status: 503, body: '' }))).status, 503)
      assert.equal((await s.execute('k', async () => ({ status: 200, body: '' }))).status, 200)
    },
  },
]
