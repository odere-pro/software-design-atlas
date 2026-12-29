/** A stand-in for the one part of Immutable.js `List` the sketch calls: `set` returns a new list, or itself when nothing changed. */
class List {
  constructor(items = []) {
    this.items = items
  }
  get(index) {
    return this.items[index]
  }
  set(index, item) {
    if (index in this.items && this.items[index] === item) return this
    const items = [...this.items]
    items[index] = item
    return new List(items)
  }
}

export default [
  {
    has: 'function replaceItem',
    proves: 'a change keeps the old version for undo, and a change to the same item adds no history',
    get: ['replaceItem', 'history'],
    modules: { immutable: { List } },
    run({ replaceItem, history }, { assert }) {
      const [a, b] = [{ id: 'a', name: 'old' }, { id: 'a', name: 'new' }]
      const v1 = { items: new List([a]) }
      const v2 = replaceItem(v1, 0, b)
      assert.equal(v1.items.get(0), a)
      assert.equal(v2.items.get(0), b)
      assert.equal(replaceItem(v2, 0, b), v2)
      assert.equal(history.length, 1)
      assert.equal(history[0], v1)
      const first = replaceItem({ items: new List() }, 0, a)
      assert.equal(first.items.get(0), a)
    },
  },
  {
    has: 'function addItem',
    proves: 'an update leaves the old cart as it was, and the freeze of v1 does not reach v1.items',
    get: ['addItem', 'v1', 'v2'],
    run({ addItem, v1, v2 }, { assert }) {
      assert.deepEqual([v1.items.length, v1.total], [0, 0])
      assert.deepEqual([v2.items.length, v2.total], [1, 500])
      const v3 = addItem(v2, { id: 'sku-2', priceCents: 1 })
      assert.equal(v3.total, 501)
      assert.equal(v3.items[0], v2.items[0])
      assert.equal(v2.items.length, 1)
      assert.throws(() => Object.defineProperty(v1, 'total', { value: 1 }), TypeError)
      assert.equal(Object.isFrozen(v1.items), false)
    },
  },
]
