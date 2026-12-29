import { createHash } from 'node:crypto'

const has = 'class HashRing'
const get = ['HashRing']
const wide = (s) => createHash('sha256').update(s).digest().readUInt32BE(0)
/** Nodes A and B share the position of their first point; the other points stay apart. */
const colliding = (s) => (s === 'A#0' || s === 'B#0' ? 7 : s === 'key' ? 5 : 1_000 + wide(s))
const keys = Array.from({ length: 20_000 }, (_, i) => `k${i}`)

const ringOf = (HashRing, nodes) => {
  const ring = new HashRing()
  for (const n of nodes) ring.addNode(n)
  return ring
}

export default [
  {
    has,
    proves: 'an added node takes only its own share of keys, and its removal gives the same keys back',
    get,
    stubs: () => ({ hash: wide }),
    run({ HashRing }, { assert }) {
      const ring = ringOf(HashRing, Array.from({ length: 10 }, (_, i) => `n${i}`))
      const before = keys.map((k) => ring.getNode(k))
      ring.addNode('n10')
      const after = keys.map((k) => ring.getNode(k))
      const moved = after.filter((n, i) => n !== before[i])
      assert.ok(moved.every((n) => n === 'n10'))
      assert.ok(moved.length > keys.length * 0.05 && moved.length < keys.length * 0.14, `${moved.length} moved`)
      ring.removeNode('n10')
      ring.removeNode('unknown')
      assert.deepEqual(keys.map((k) => ring.getNode(k)), before)
    },
  },
  {
    has,
    proves: 'a ring with no node reports it instead of returning undefined',
    get,
    stubs: () => ({ hash: wide }),
    run({ HashRing }, { assert }) {
      const ring = new HashRing()
      assert.throws(() => ring.getNode('key'), /no nodes/)
      ring.addNode('A')
      assert.equal(ring.getNode('key'), 'A')
      ring.removeNode('A')
      assert.throws(() => ring.getNode('key'), /no nodes/)
    },
  },
  {
    has,
    proves: 'two points on one position get the same owner in any order, and a removal keeps the point of the other node',
    get,
    stubs: () => ({ hash: colliding }),
    run({ HashRing }, { assert }) {
      const ab = ringOf(HashRing, ['A', 'B', 'C'])
      const ba = ringOf(HashRing, ['C', 'B', 'A'])
      assert.equal(ab.getNode('key'), ba.getNode('key'))
      ab.removeNode('B')
      assert.equal(ab.getNode('key'), 'A')
      ba.removeNode('A')
      assert.equal(ba.getNode('key'), 'B')
    },
  },
]
