const HAS = 'class MockEmailSender'
const setup = (signUp) => ({ SignupService: class { constructor(sender) { this.sender = sender } signUp(to) { signUp(this.sender, to) } } })
const correct = (sender, to) => sender.send(to, 'Welcome')
const swallow = (call) => { try { call() } catch { /* the code under test hides the error */ } }

export default [
  {
    has: HAS,
    proves: 'one correct send passes, and a missing send fails at verify()',
    get: ['MockEmailSender'],
    stubs: () => setup(correct),
    run({ MockEmailSender }, { assert }) {
      const mock = new MockEmailSender()
      mock.verify()
      mock.expectSend('a@x.com', 'Welcome')
      assert.throws(() => mock.verify(), /expected 1 send\(\), got 0/)
      mock.send('a@x.com', 'Welcome')
      mock.verify()
    },
  },
  {
    has: HAS,
    proves: 'a wrong or extra call throws at once, and verify() still fails when the code swallows that error',
    get: ['MockEmailSender'],
    stubs: () => setup(correct),
    run({ MockEmailSender }, { assert }) {
      const good = ['a@x.com', 'Welcome']
      const wrong = ['b@x.com', 'Welcome']
      for (const calls of [[good, wrong], [wrong, good], [good, good], [wrong]]) {
        const mock = new MockEmailSender()
        mock.expectSend(...good)
        let threw = 0
        for (const call of calls) swallow(() => { threw++; mock.send(...call); threw-- })
        assert.equal(threw, 1)
        assert.throws(() => mock.verify(), /unexpected call|extra call/)
      }
      const none = new MockEmailSender()
      assert.throws(() => none.send(...good), /unexpected call/)
      assert.throws(() => none.verify(), /unexpected call/)
    },
  },
]
