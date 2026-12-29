const none = () => ({})

/** A stand-in for the vendor SDK: it records what it was sent, then answers or fails. */
const vendor = answer => {
  const sent = []
  return { sent, charge: async (...args) => { sent.push(args); return answer() } }
}

class PaymentDeclined extends Error {}
class PaymentOutcomeUnknown extends Error {}
/** The caller must read "no" and "unknown" from the type alone, so neither error may pass for the other. */
const only = (assert, yes, no) => e => {
  assert.ok(e instanceof yes && !(e instanceof no), `the caller got ${e.name} ${e.constructor.name}: ${e.message}`)
  return true
}

export default [
  {
    has: 'class VendorPayments implements Payments',
    proves: 'cents reach the vendor as exact dollars, and a declined status becomes the declined error',
    get: ['VendorPayments'],
    stubs: () => ({ PaymentDeclined, PaymentOutcomeUnknown }),
    async run({ VendorPayments }, { assert }) {
      const ok = vendor(() => ({ status: 'ok', reference: 'r1' }))
      const adapter = new VendorPayments(ok)
      for (const cents of [4250, 1999, 1, 110, 100_000_001]) {
        assert.equal(await adapter.pay(cents), 'r1')
        const [dollars, currency] = ok.sent.at(-1)
        assert.equal(String(dollars), String(Number(`${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`)))
        assert.equal(currency, 'USD')
      }
      const declined = new VendorPayments(vendor(() => ({ status: 'declined', reference: 'r2' })))
      await assert.rejects(declined.pay(4250), only(assert, PaymentDeclined, PaymentOutcomeUnknown))
    },
  },
  {
    has: 'class VendorPayments implements Payments',
    proves: 'a failed call or an unmapped status reaches the caller as an unknown outcome, never as a decline or the SDK\'s own error',
    get: ['VendorPayments'],
    stubs: () => ({ PaymentDeclined, PaymentOutcomeUnknown }),
    async run({ VendorPayments }, { assert }) {
      const down = new VendorPayments(vendor(() => { throw new TypeError('SDK timeout') }))
      const later = new VendorPayments(vendor(() => ({ status: 'timeout', reference: 'r3' })))
      for (const a of [down, later]) await assert.rejects(a.pay(4250), only(assert, PaymentOutcomeUnknown, PaymentDeclined))
    },
  },
  {
    has: 'class VendorPaymentAdapter',
    proves: 'cents reach the vendor as exact dollar text, a decline is a definite no, and a failed call is an unknown outcome',
    get: ['VendorPaymentAdapter', 'PaymentDeclined', 'PaymentOutcomeUnknown', 'reference'],
    stubs: none,
    async run({ VendorPaymentAdapter, PaymentDeclined: No, PaymentOutcomeUnknown: Unknown, reference }, { assert }) {
      assert.equal(reference, 'txn_8f21')
      const ok = vendor(() => ({ status: 'ok', txnId: 't1' }))
      const adapter = new VendorPaymentAdapter(ok)
      for (let cents = 0; cents <= 100_000; cents++) {
        await adapter.pay(cents)
        const text = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
        assert.deepEqual(ok.sent.at(-1), [text, 'usd'])
      }
      assert.deepEqual(await adapter.pay(2500), { reference: 't1' })
      const declined = new VendorPaymentAdapter(vendor(() => ({ status: 'declined', txnId: 't2' })))
      await assert.rejects(declined.pay(2500), only(assert, No, Unknown))
      const cause = new TypeError('SDK timeout')
      const down = new VendorPaymentAdapter(vendor(() => { throw cause }))
      await assert.rejects(down.pay(2500), e => only(assert, Unknown, No)(e) && e.cause === cause)
    },
  },
  {
    has: 'class VendorPaymentAdapter',
    proves: 'a status the adapter has no mapping for is reported as an unknown outcome, never as paid or declined',
    get: ['VendorPaymentAdapter', 'PaymentDeclined', 'PaymentOutcomeUnknown'],
    stubs: none,
    async run({ VendorPaymentAdapter, PaymentDeclined: No, PaymentOutcomeUnknown: Unknown }, { assert }) {
      const later = new VendorPaymentAdapter(vendor(() => ({ status: 'timeout', txnId: 't3' })))
      await assert.rejects(later.pay(2500), only(assert, Unknown, No))
    },
  },
]
