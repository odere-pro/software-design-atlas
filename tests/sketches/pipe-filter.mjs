export default [
  {
    has: 'function* maskEmail',
    proves: 'no part of an address reaches the log, a record with no user passes, and one line is read at a time',
    get: ['parse', 'dropHealth', 'maskEmail'],
    stubs: () => ({ readLines: () => [] }),
    run({ parse, dropHealth, maskEmail }, { assert }) {
      let read = 0
      function* lines() {
        for (const r of [
          { path: '/health', user: 'probe' },
          { path: '/a', user: 'jane.doe@example.com' },
          { path: '/b' },
        ]) {
          read++
          yield JSON.stringify(r)
        }
      }
      const out = maskEmail(dropHealth(parse(lines())))
      const first = out.next().value
      assert.equal(first.path, '/a')
      assert.doesNotMatch(JSON.stringify(first), /jane|doe|example/)
      assert.equal(read, 2, 'the last line must not be read yet')
      assert.deepEqual([...out], [{ path: '/b', user: undefined }])
      assert.deepEqual([...maskEmail(dropHealth(parse([])))], [])
      assert.throws(() => [...parse(['not json'])], SyntaxError)
    },
  },
  {
    has: 'const double',
    proves: 'a filter pulls one item only when the next stage asks, and composes by shape',
    get: ['double', 'format'],
    async run({ double, format }, { assert }) {
      let made = 0
      async function* numbers() {
        for (const n of [1, 2, 3]) {
          made++
          yield n
        }
      }
      const out = format(double(numbers()))[Symbol.asyncIterator]()
      assert.equal(made, 0)
      assert.equal((await out.next()).value, 'value=2')
      assert.equal(made, 1)
      assert.equal((await out.next()).value, 'value=4')
    },
  },
]
