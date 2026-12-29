/** Group pairs by key, as the shuffle does. */
const group = pairs => {
  const out = new Map()
  for (const [k, v] of pairs) out.set(k, [...(out.get(k) ?? []), v])
  return out
}

export default [
  {
    has: 'combiner and reducer share one fold',
    proves: 'the totals are the same when the combiner runs zero, one or many times, and a blank line or an indent is not a word',
    get: ['map', 'sum'],
    run({ map, sum }, { assert }) {
      const splits = [['the cat', '  the dog'], ['', 'the end '], ['cat cat']]
      const fold = pairs => [...group(pairs)].map(([k, vs]) => sum(k, vs))
      const job = combines => {
        const sent = splits.flatMap(lines => {
          let pairs = lines.flatMap(l => map(l))
          for (let i = 0; i < combines; i++) pairs = fold(pairs)
          return pairs
        })
        return { totals: new Map(fold(sent)), sent: sent.filter(([k]) => k === 'cat').length }
      }
      const want = new Map([['the', 3], ['cat', 3], ['dog', 1], ['end', 1]])
      for (const n of [0, 1, 3]) assert.deepEqual(job(n).totals, want, `combiner run ${n} times`)

      // One pair for each map task that holds the key, instead of one for each occurrence.
      assert.equal(job(0).sent, 3)
      assert.equal(job(1).sent, 2)
    },
  },
  {
    has: 'function mapReduce(docs: string[])',
    proves: 'each word is folded once over all documents, whatever their order, and an empty input gives an empty result',
    get: ['map', 'mapReduce'],
    run({ map, mapReduce }, { assert }) {
      const docs = ['the cat sat', 'the dog sat']
      const want = new Map([['the', 2], ['cat', 1], ['sat', 2], ['dog', 1]])
      assert.deepEqual(mapReduce(docs), want)
      assert.deepEqual(mapReduce([...docs].reverse()), want)
      assert.deepEqual(mapReduce(docs), want, 'a second run gives the same answer')

      assert.deepEqual(map(''), [])
      assert.deepEqual(mapReduce([]), new Map())
      assert.deepEqual(mapReduce(['', ' ?! ']), new Map())
      // Names that live on Object.prototype are words like any other.
      assert.deepEqual(mapReduce(['constructor constructor']), new Map([['constructor', 2]]))
    },
  },
]
