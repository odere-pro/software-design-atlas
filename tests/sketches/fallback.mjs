const failure = kind => Object.assign(new Error(kind), { kind })
const answers = { ok: async () => ['a', 'b'] }
const DOWN = ['timeout', 'network', '5xx', 'breaker open']

export default [
  {
    has: 'async function recommendations',
    proves: 'a dependency failure returns a young copy or the default with its tier, and a bug is rethrown',
    get: ['recommendations', 'cache', 'MAX_AGE_MS'],
    stubs: () => ({
      fetchRecommendations: userId => answers[userId](),
      withTimeout: promise => promise,
      isDependencyFailure: err => DOWN.includes(err.kind),
    }),
    async run({ recommendations, cache, MAX_AGE_MS }, { assert }) {
      const popular = ['popular-1', 'popular-2', 'popular-3']
      for (const kind of DOWN) {
        // An empty start: no copy yet, so the default answers.
        answers.u = async () => { throw failure(kind) }
        cache.clear()
        assert.deepEqual(await recommendations('u'), { value: popular, tier: 'default' })
        // A good call saves the copy that the next failure serves.
        answers.u = answers.ok
        assert.deepEqual(await recommendations('u'), { value: ['a', 'b'], tier: 'live' })
        answers.u = async () => { throw failure(kind) }
        assert.deepEqual(await recommendations('u'), { value: ['a', 'b'], tier: 'stale' })
        cache.get('u').at -= MAX_AGE_MS
        assert.equal((await recommendations('u')).tier, 'default')
      }
      answers.u = async () => { throw new TypeError('a bug') }
      await assert.rejects(recommendations('u'), /a bug/)
    },
  },
]
