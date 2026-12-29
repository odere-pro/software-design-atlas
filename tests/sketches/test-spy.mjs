export default [
  {
    has: 'class NotifierSpy',
    proves: 'the test passes for one confirmation and fails for a missing, repeated or misdirected one',
    get: ['NotifierSpy', 'OrderService'],
    stubs: () => {
      const tests = []
      return { tests, test: (name, body) => tests.push(body), expect: () => ({ toEqual() {} }) }
    },
    run({ NotifierSpy, OrderService }, { assert, stubs: { tests } }) {
      assert.equal(tests.length, 1)
      tests[0]()
      const recipients = (act) => {
        const spy = new NotifierSpy()
        assert.deepEqual(spy.calls, [])
        act(new OrderService(spy), spy)
        return spy.calls.map((call) => call.to)
      }
      const order = { id: '42', email: 'a@b.com' }
      assert.deepEqual(recipients((service) => service.placeOrder(order)), ['a@b.com'])
      assert.notDeepEqual(recipients(() => {}), ['a@b.com'])
      assert.notDeepEqual(recipients((service) => (service.placeOrder(order), service.placeOrder(order))), ['a@b.com'])
      assert.notDeepEqual(recipients((_, spy) => spy.send('b@b.com', 'x')), ['a@b.com'])
    },
  },
]
