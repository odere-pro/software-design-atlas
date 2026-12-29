/** The page's own table, kept by the first sketch case and given to the second sketch, which reads it. */
const page = {}
class UnknownCrmStatus extends Error {}

const record = row => ({ cust_id: '7', full_nm: 'Ada', acct_status: 'A', ...row })
const acl = (CustomerAcl, row) => new CustomerAcl({ fetchRecord: async id => record({ cust_id: id, ...row }) })

export default [
  {
    has: 'const CRM_STATUS',
    proves: 'a known CRM code becomes a billing state, and a code with no row is rejected',
    get: ['CRM_STATUS', 'toBillingState'],
    stubs: () => ({ UnknownCrmStatus }),
    run({ CRM_STATUS, toBillingState }, { assert }) {
      assert.deepEqual(['A1', 'I1', 'S1'].map(toBillingState), ['active', 'inactive', 'suspended'])
      for (const code of Object.keys(CRM_STATUS)) assert.ok(['active', 'inactive', 'suspended'].includes(toBillingState(code)), code)
      for (const code of ['X13', '', undefined]) assert.throws(() => toBillingState(code), UnknownCrmStatus, `code ${code}`)
    },
  },
  {
    has: 'interface LegacyCustomerRecord',
    proves: 'each legacy status has one state in our words',
    get: ['STATUS'],
    run({ STATUS }, { assert }) {
      page.STATUS = STATUS
      assert.deepEqual({ ...STATUS }, { A: 'active', I: 'inactive', S: 'suspended' })
    },
  },
  {
    has: 'class CustomerAcl',
    proves: 'the caller gets a customer in our names only, and an unmapped status is rejected',
    get: ['CustomerAcl'],
    stubs: () => ({ STATUS: page.STATUS }),
    async run({ CustomerAcl }, { assert }) {
      assert.deepEqual(await acl(CustomerAcl).getCustomer('7'), { id: '7', name: 'Ada', status: 'active' })
      assert.equal((await acl(CustomerAcl, { acct_status: 'S' }).getCustomer('7')).status, 'suspended')
      await assert.rejects(acl(CustomerAcl, { acct_status: 'X' }).getCustomer('7'), /unmapped acct_status: X/)
    },
  },
  {
    has: 'class CustomerAcl',
    proves: 'a field the other side renamed is rejected at the layer, not passed on as undefined',
    get: ['CustomerAcl'],
    stubs: () => ({ STATUS: page.STATUS }),
    async run({ CustomerAcl }, { assert }) {
      for (const row of [{ full_nm: undefined, full_name: 'Ada' }, { cust_id: undefined, customer_id: '7' }]) {
        const got = await acl(CustomerAcl, row).getCustomer('7').catch(e => e)
        assert.ok(got instanceof Error, `the domain received ${JSON.stringify(got)}, a customer with a field missing`)
      }
    },
  },
  {
    has: 'class CustomerAcl',
    proves: 'the translator only maps data: it runs with no client, answers at once and leaves its input alone',
    get: ['toCustomer'],
    stubs: () => ({ STATUS: page.STATUS }),
    run({ toCustomer }, { assert }) {
      const input = Object.freeze(record())
      assert.deepEqual(toCustomer(input), { id: '7', name: 'Ada', status: 'active' })
      assert.throws(() => toCustomer(record({ acct_status: 'X' })), /unmapped acct_status: X/)
    },
  },
]
