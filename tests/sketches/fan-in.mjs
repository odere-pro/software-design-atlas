const after = (ms, v) => () => new Promise(r => setTimeout(r, ms, v))
const fails = () => Promise.reject(new Error('source down'))
const never = () => new Promise(() => {})

export default [
  {
    has: 'async function fanInQuorum',
    proves: 'the join returns every result in order, and one rejection rejects it',
    get: ['fanInJoin'],
    async run({ fanInJoin }, { assert }) {
      assert.deepEqual(await fanInJoin([after(10, 'a'), after(1, 'b')]), ['a', 'b'])
      assert.deepEqual(await fanInJoin([]), [])
      await assert.rejects(fanInJoin([after(1, 'a'), fails]), /source down/)
    },
  },
  {
    has: 'async function fanInQuorum',
    proves: 'the caller can tell a quorum that was met from one that failures or the deadline cut short',
    get: ['fanInQuorum'],
    async run({ fanInQuorum }, { assert }) {
      const met = await fanInQuorum([after(1, 'a'), after(2, 'b'), never], 2, 200)
      assert.deepEqual(met, { values: ['a', 'b'], quorumMet: true, partial: true })
      const failed = await fanInQuorum([after(1, 'a'), fails, fails], 2, 200)
      assert.equal(failed.quorumMet, false)
      const late = await fanInQuorum([after(1, 'a'), never, never], 2, 30)
      assert.deepEqual(late, { values: ['a'], quorumMet: false, partial: true })
      const all = await fanInQuorum([after(1, 'a'), after(2, 'b')], 2, 200)
      assert.deepEqual(all, { values: ['a', 'b'], quorumMet: true, partial: false })
    },
  },
  {
    has: 'async function fanInQuorum',
    proves: 'a result after the settle is ignored, and a quorum that no answer can reach does not wait for the deadline',
    get: ['fanInQuorum'],
    async run({ fanInQuorum }, { assert }) {
      const got = await fanInQuorum([after(1, 'a'), after(20, 'late')], 1, 200)
      await after(40)()
      assert.deepEqual(got.values, ['a'])
      const start = Date.now()
      assert.equal((await fanInQuorum([], 1, 2000)).quorumMet, false)
      assert.equal((await fanInQuorum([after(1, 'a')], 2, 2000)).quorumMet, false)
      assert.ok(Date.now() - start < 1000, 'waited for the deadline')
    },
  },
]
