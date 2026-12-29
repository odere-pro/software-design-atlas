/** Records what leaves the resequencer; `fail` names a sequence number whose next release throws once. */
function stubs() {
  return { out: [], gaps: [], dead: [], fail: null, failDead: false }
}

const has = 'class Resequencer {'
const get = ['Resequencer']
const msg = (seq, key = 'o-9') => ({ key, seq, body: null })
const make = (Resequencer, x) => new Resequencer(
  (m) => {
    if (x.fail === m.seq) { x.fail = null; throw new Error('consumer down') }
    x.out.push(m.seq)
  },
  (key, from, to) => x.gaps.push([key, from, to]),
  (m) => {
    if (x.failDead) { x.failDead = false; throw new Error('channel down') }
    x.dead.push(m.seq)
  },
)

export default [
  {
    has, get, stubs,
    proves: 'messages that arrive as 1, 3, 4, 2 leave in order, and a duplicate is dropped',
    run({ Resequencer }, { assert, stubs: x }) {
      const r = make(Resequencer, x)
      for (const s of [1, 3, 4, 2, 2]) r.accept(msg(s))
      assert.deepEqual(x.out, [1, 2, 3, 4])
      assert.deepEqual(x.dead, [])
    },
  },
  {
    has, get, stubs,
    proves: 'a release that throws in the middle of a drain neither stalls the key nor repeats a message',
    run({ Resequencer }, { assert, stubs: x }) {
      const r = make(Resequencer, x)
      r.accept(msg(2))
      x.fail = 2
      assert.throws(() => r.accept(msg(1)))
      r.accept(msg(1)) // redelivered, already released
      r.accept(msg(2)) // redelivered, still held
      r.accept(msg(3))
      assert.deepEqual(x.out, [1, 2, 3])
      assert.deepEqual(x.gaps, [])
    },
  },
  {
    has, get, stubs,
    proves: 'a timeout after a failed release retries the held message and reports no gap',
    run({ Resequencer }, { assert, stubs: x }) {
      const r = make(Resequencer, x)
      r.accept(msg(2))
      x.fail = 2
      assert.throws(() => r.accept(msg(1)))
      r.giveUp('o-9')
      assert.deepEqual(x.out, [1, 2])
      assert.deepEqual(x.gaps, [])
    },
  },
  {
    has, get, stubs,
    proves: 'a timeout skips the gap once, and the late original is dead-lettered even after a failed attempt',
    run({ Resequencer }, { assert, stubs: x }) {
      const r = make(Resequencer, x)
      r.giveUp('o-9') // nothing held yet
      for (const s of [1, 3, 4]) r.accept(msg(s))
      r.giveUp('o-9')
      r.giveUp('o-9')
      assert.deepEqual(x.out, [1, 3, 4])
      assert.deepEqual(x.gaps, [['o-9', 2, 3]])
      x.failDead = true
      assert.throws(() => r.accept(msg(2)))
      r.accept(msg(2))
      r.accept(msg(2))
      assert.deepEqual(x.dead, [2])
    },
  },
]
