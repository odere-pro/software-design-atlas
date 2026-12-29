export default [
  {
    has: 'class Flag implements Rule',
    proves: 'a rule tree reads only the facts its context holds, and one tree serves many contexts',
    get: ['Flag', 'And', 'Not', 'rule'],
    run({ Flag, And, Not, rule }, { assert }) {
      assert.equal(rule.evaluate({ betaTester: true, suspended: false }), true)
      assert.equal(rule.evaluate({ betaTester: true, suspended: true }), false)
      assert.equal(rule.evaluate({ betaTester: true }), true)
      assert.equal(rule.evaluate({}), false)
      for (const name of ['constructor', 'toString', '__proto__']) {
        assert.equal(new Flag(name).evaluate({}), false)
        assert.equal(new And(new Flag('a'), new Not(new Flag(name))).evaluate({ a: true }), true)
      }
    },
  },
]
