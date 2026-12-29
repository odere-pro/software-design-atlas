/** Three consumers that record what they get; `fail` names the one whose handler throws. */
function stubs() {
  const got = {}
  const consumer = (name, opt = {}) => ({
    name,
    wants: opt.wants ?? (() => true),
    async handle(m) {
      if (opt.fail) throw new Error('down')
      got[name] = m
      opt.then?.(m)
    },
  })
  return { got, consumer }
}

const has = 'async function fanOut('
const get = ['fanOut']

export default [
  {
    has, get, stubs,
    proves: 'a change the caller makes right after an un-awaited call reaches no branch, and no handler runs before the call returns',
    async run({ fanOut }, { assert, stubs: x }) {
      const m = { type: 'order', body: { total: 1 } }
      const done = fanOut([x.consumer('a'), x.consumer('b')], m)
      assert.deepEqual(x.got, {})
      m.body.total = 99
      await done
      assert.equal(x.got.a.body.total, 1)
      assert.equal(x.got.b.body.total, 1)
    },
  },
  {
    has, get, stubs,
    proves: 'a failing filter or handler stops only its own branch, a filter skips a branch, and copies are independent',
    async run({ fanOut }, { assert, stubs: x }) {
      await fanOut([
        x.consumer('bad', { fail: true }),
        x.consumer('badFilter', { wants() { throw new Error('bad filter') } }),
        x.consumer('skipped', { wants: () => false }),
        x.consumer('a', { then(m) { m.body.total = 7 } }),
        x.consumer('b'),
      ], { type: 'order', body: { total: 1 } })
      assert.deepEqual(Object.keys(x.got).sort(), ['a', 'b'])
      assert.equal(x.got.b.body.total, 1)
    },
  },
  {
    has, get, stubs,
    proves: 'no consumers, or a message that cannot be cloned, does not reject the call',
    async run({ fanOut }, { assert, stubs: x }) {
      await fanOut([], { type: 'order', body: null })
      await fanOut([x.consumer('a')], { type: 'order', body: () => {} })
      assert.deepEqual(x.got, {})
    },
  },
]
