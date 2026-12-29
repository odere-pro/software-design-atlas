const has = 'function build('
const get = ['build', 'diff']

export default [
  {
    has, get,
    proves: 'equal data gives no differing range, also with one range or none',
    run({ build, diff }, { assert }) {
      for (const data of [[], [['a=1']], [['a=1'], ['b=2'], []]]) {
        assert.deepEqual(diff(build(data), build(structuredClone(data))), [])
      }
    },
  },
  {
    has, get,
    proves: 'exactly the ranges that differ are listed, and none after the repair',
    run({ build, diff }, { assert }) {
      const a = Array.from({ length: 5 }, (_, i) => [`k${i}=1`, `m${i}=1`])
      const b = structuredClone(a)
      b[1].pop()
      b[4][0] = 'k4=2'
      assert.deepEqual(diff(build(a), build(b)), [1, 4])
      assert.deepEqual(diff(build(a), build(a.slice())), [])
    },
  },
  {
    has, get,
    proves: 'two ranges whose entries only join to the same text still differ',
    run: ({ build, diff }, { assert }) =>
      assert.deepEqual(diff(build([['a|b'], ['c']]), build([['a', 'b'], ['c']])), [0]),
  },
  {
    has: 'function diff(a: Node, b: Node, out: Range[])',
    get: ['diff'],
    proves: 'a subtree with equal hashes is skipped and only the differing leaf is listed',
    run({ diff }, { assert }) {
      const leaf = (hash, range) => ({ hash, range, isLeaf: true, children: [] })
      const root = (hash, ...children) => ({ hash, isLeaf: false, children })
      const out = []
      diff(root('r1', leaf('x', 0), leaf('y', 1)), root('r2', leaf('x', 0), leaf('z', 1)), out)
      assert.deepEqual(out, [1])
      const same = []
      diff(root('r1', leaf('x', 0)), root('r1', leaf('x', 0)), same)
      assert.deepEqual(same, [])
    },
  },
]
