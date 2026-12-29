const quiet = () => {
  const lines = []
  return { lines, console: { log: (...args) => { lines.push(args) } } }
}

export default [
  {
    has: 'function pipe(',
    proves: 'the stages run left to right, the tap logs the value and passes it on, and a second call starts fresh',
    get: ['toTotal'],
    stubs: quiet,
    run({ toTotal }, { assert, stubs: { lines } }) {
      lines.length = 0
      assert.equal(toTotal('  21 '), 'total: 42')
      assert.equal(toTotal('5'), 'total: 10')
      assert.deepEqual(lines, [['parsed', 21], ['parsed', 5]])
    },
  },
  {
    has: 'function pipe(',
    proves: 'an empty pipe returns its input, a bad value flows through unseen, and a stage that throws stops the chain',
    get: ['pipe', 'toTotal'],
    stubs: quiet,
    run({ pipe, toTotal }, { assert }) {
      assert.equal(pipe()('same'), 'same')
      assert.equal(toTotal('5O'), 'total: NaN')
      let reached = false
      const broken = pipe(() => { throw new Error('stage 1') }, () => { reached = true })
      assert.throws(() => broken(1), /stage 1/)
      assert.equal(reached, false)
    },
  },
]
