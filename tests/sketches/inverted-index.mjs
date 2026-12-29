/** A list that counts how many of its ids are read, so a case can see the work done. */
const counted = (n, step, reads) => new Proxy(Array.from({ length: n }, (_, i) => i * step), {
  get(t, k) { if (typeof k === 'string' && /^\d+$/.test(k)) reads.n++; return Reflect.get(t, k) },
})

export default [
  {
    has: 'const postings = new Map<string, number[]>()',
    proves: 'an AND query returns exactly the documents that hold every word, and it reads only the lists of its words',
    get: ['postings', 'add', 'search', 'intersect'],
    run({ postings, add, search, intersect }, { assert }) {
      assert.deepEqual(search('waterproof jacket'), [1])

      // Against a scan of the same documents, for every pair and triple of words.
      const words = ['wool', 'jacket', 'rain', 'boots', 'red', 'wine', 'the']
      const docs = new Map([[1, 'Waterproof rain jacket'], [2, 'Wool jacket'], [3, 'Waterproof boots']])
      for (let id = 4; id < 400; id++) {
        const text = words.filter((_, k) => (id * 7919 + k * 104729) % (k + 2) === 0).join(', ').toUpperCase()
        docs.set(id, `${text} ${text}`)
        add(id, docs.get(id))
      }
      const scan = ws => [...docs].filter(([, t]) => ws.every(w => t.toLowerCase().split(/[^a-z0-9]+/).includes(w))).map(([id]) => id)
      for (const a of words) for (const b of words) for (const c of words) {
        assert.deepEqual(search(`${a} ${b} ${c}`), scan([a, b, c]), `${a} ${b} ${c}`)
      }
      for (const [t, list] of postings) assert.deepEqual(list, [...new Set(list)].sort((x, y) => x - y), `${t} is not sorted and unique`)

      // The failure paths: a word nobody wrote, and no word at all.
      assert.deepEqual(search('jacket missing'), [])
      assert.deepEqual(search('missing'), [])
      assert.deepEqual(search(''), [])
      assert.deepEqual(search(' ?! '), [])

      // A one-word result is the caller's own list: changing it leaves the index whole.
      const before = [...search('jacket')]
      search('jacket').push(-1)
      assert.deepEqual(search('jacket'), before)

      // Words outside ASCII are terms too.
      add(400, 'Café über naïve')
      assert.deepEqual(search('café naïve'), [400])
      assert.deepEqual(search('caf'), [])

      // Only the lists of the query words are touched.
      const reads = { n: 0 }
      postings.set('unrelated', counted(10_000, 1, reads))
      search('waterproof jacket')
      assert.equal(reads.n, 0)
      postings.delete('unrelated')

      // The merge stops at the end of the shorter list.
      const long = { n: 0 }
      assert.deepEqual(intersect([1, 3], counted(10_000, 1, long)), [1, 3])
      assert.ok(long.n < 20, `${long.n} reads of the long list`)
    },
  },
]
