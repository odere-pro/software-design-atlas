const charges = () => ({
  chargeCard: async a => `card:${a}`,
  chargePaypal: async a => { throw new Error(`paypal declined ${a}`) },
  refundCard: async a => `card refund:${a}`,
  refundPaypal: async a => `paypal refund:${a}`,
})

export default [
  {
    has: 'const checkout = (kind: string, amount: number)',
    proves: 'checkout gives the caller the same outcome as the switch it replaces, a failed charge included',
    get: ['pay', 'checkout'],
    stubs: charges,
    async run({ pay, checkout }, { assert }) {
      assert.equal(await pay('card', 5), 'card:5')
      assert.equal(await checkout('card', 5), 'card:5')
      await assert.rejects(async () => pay('paypal', 5), /paypal declined 5/)
      await assert.rejects(async () => checkout('paypal', 5), /paypal declined 5/)
    },
  },
  {
    has: 'const checkout = (kind: string, amount: number)',
    proves: 'a name that no one registered is an unknown method, inherited object names included',
    get: ['pay', 'checkout'],
    stubs: charges,
    async run({ pay, checkout }, { assert }) {
      for (const kind of ['bank', 'constructor', 'toString']) {
        assert.throws(() => pay(kind, 5), /unknown method/)
        assert.throws(() => checkout(kind, 5), /unknown method/)
      }
    },
  },
]
