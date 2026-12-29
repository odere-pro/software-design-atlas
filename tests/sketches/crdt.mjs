const sketch = { has: 'function mergeSet' }
const emptySet = () => ({ adds: new Map(), removed: new Set() })
const copy = (s) => ({ adds: new Map(s.adds), removed: new Set(s.removed) })
/** Compaction as the page describes it: once all replicas confirm, a removed tag and its add both go. */
const compact = (s) => ({ adds: new Map([...s.adds].filter(([tag]) => !s.removed.has(tag))), removed: new Set() })

export default [
  {
    ...sketch,
    proves: 'a counter merge gives 65 likes in any order, in any grouping and with repeats',
    get: ['inc', 'value', 'mergeCounter'],
    run({ inc, value, mergeCounter }, { assert }) {
      const count = (me, n) => { let c = {}; for (let i = 0; i < n; i++) c = inc(c, me); return c }
      const a = count('A', 40)
      const b = count('B', 25)
      const c = count('C', 7)
      assert.equal(value(mergeCounter(a, b)), 65)
      assert.deepEqual(mergeCounter(a, b), mergeCounter(mergeCounter(b, a), b))
      assert.deepEqual(mergeCounter(mergeCounter(a, b), c), mergeCounter(a, mergeCounter(b, c)))
    },
  },
  {
    ...sketch,
    proves: 'late and repeated deltas do no harm, and a lost delta leaves a gap that full state closes',
    get: ['inc', 'value', 'mergeCounter', 'add', 'has', 'mergeSet'],
    run({ inc, value, mergeCounter, add, has, mergeSet }, { assert }) {
      const states = [{}]
      for (let i = 0; i < 3; i++) states.push(inc(states[i], 'A'))
      assert.equal(value([3, 1, 2, 1].reduce((c, i) => mergeCounter(c, states[i]), {})), 3)
      const delta = (item, tag) => { const d = emptySet(); add(d, item, tag); return d }
      const full = [delta('x', 't1'), delta('y', 't2'), delta('z', 't3')].reduce(mergeSet)
      const gap = mergeSet(delta('z', 't3'), delta('x', 't1'))
      assert.equal(has(gap, 'y'), false)
      assert.equal(has(mergeSet(gap, full), 'y'), true)
    },
  },
  {
    ...sketch,
    proves: 'a remove deletes only the add it saw, so milk added again on the laptop stays, in either merge order',
    get: ['add', 'remove', 'has', 'mergeSet'],
    run({ add, remove, has, mergeSet }, { assert }) {
      const phone = emptySet()
      add(phone, 'milk', 't1')
      const laptop = copy(phone)
      remove(phone, 'milk')
      assert.equal(has(phone, 'milk'), false)
      assert.equal(has(mergeSet(phone, laptop), 'milk'), false)
      add(laptop, 'milk', 't2')
      assert.equal(has(mergeSet(phone, laptop), 'milk'), true)
      assert.equal(has(mergeSet(laptop, phone), 'milk'), true)
    },
  },
  {
    ...sketch,
    proves: 'after compaction, merging the old state of a late replica brings a removed item back, and replacing it loses an unsent add',
    get: ['add', 'remove', 'has', 'mergeSet'],
    run({ add, remove, has, mergeSet }, { assert }) {
      const live = emptySet()
      add(live, 'x', 't1')
      const late = copy(live)
      remove(live, 'x')
      add(late, 'offline', 't2')
      assert.equal(has(mergeSet(live, late), 'x'), false)
      const compacted = compact(live)
      assert.equal(has(mergeSet(compacted, late), 'x'), true)
      const replaced = copy(compacted)
      assert.equal(has(replaced, 'x'), false)
      assert.equal(has(replaced, 'offline'), false)
      add(replaced, 'offline', 't3')
      assert.equal(has(replaced, 'offline'), true)
    },
  },
  {
    ...sketch,
    proves: 'the slot of a retired replica holds part of the total, so dropping it lowers the count',
    get: ['value', 'mergeCounter'],
    run({ value, mergeCounter }, { assert }) {
      const { B: _retired, ...rest } = mergeCounter({ A: 40 }, { B: 25 })
      assert.equal(value(rest), 40)
    },
  },
]
