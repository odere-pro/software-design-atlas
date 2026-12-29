const CONTACT = { profile: { contact: { addresses: [{ email: 'ann@example.com' }] } } }

// A mailer whose send() needs its receiver, as a class instance does.
class Mailer {
  sent = []
  send(to, text) { this.sent.push([to, text]) }
}

export default [
  {
    has: 'class Invoice {',
    proves: 'both versions send the same text to the same address through a mailer that needs its receiver, and the new Customer finds the same email',
    get: ['Invoice', 'Customer'],
    stubs: () => ({
      mailer: new Mailer(),
      render: rows => rows.join(','),
      db: { query: (sql, id) => [`${id}-line`] },
      id: 'inv1',
      customer: { ...CONTACT, email: () => 'ann@example.com' },
    }),
    run({ Invoice, Customer }, { assert, stubs }) {
      const { mailer, customer, db, id } = stubs
      assert.deepEqual(mailer.sent, [['ann@example.com', 'inv1-line']], 'the wiring at the end of the sketch sends')
      Object.assign(new Invoice(), { id }).send(customer, db)
      assert.deepEqual(mailer.sent[1], mailer.sent[0])
      assert.equal(Object.assign(new Customer(), CONTACT).email(), 'ann@example.com')
    },
  },
]
