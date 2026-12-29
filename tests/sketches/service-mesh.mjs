let answers = []
let calls = []
const reply = (status, body = 'x') => () => new Response(body, { status })
const refused = () => { throw new Error('connection refused') }

export default [
  {
    has: 'class MeshProxy',
    get: ['MeshProxy'],
    proves: 'a safe call is retried, a POST gets one try, and the app gets the last 5xx response as it came',
    stubs: () => ({ fetch: async (_, { method }) => { calls.push(method); return answers[calls.length - 1]() } }),
    async run({ MeshProxy }, { assert }) {
      const proxy = new MeshProxy()
      const send = async (method, list) => {
        calls = []
        answers = list
        const res = await proxy.forward(method, 'http://b/')
        return [res.status, await res.text(), calls.length]
      }
      assert.deepEqual(await send('GET', [reply(200, 'hello')]), [200, 'hello', 1])
      assert.deepEqual(await send('GET', [reply(503), refused, reply(200, 'hello')]), [200, 'hello', 3])
      assert.deepEqual(await send('GET', [reply(503), reply(503), reply(502, 'why')]), [502, 'why', 3])
      assert.deepEqual(await send('POST', [reply(503, 'full')]), [503, 'full', 1])
      assert.deepEqual(await send('GET', [reply(404, 'none')]), [404, 'none', 1])
      await assert.rejects(send('GET', [reply(503), refused, refused]), /connection refused/)
      assert.equal(calls.length, 3)
      await assert.rejects(send('POST', [refused]), /connection refused/)
      assert.equal(calls.length, 1)

      proxy.applyConfig({ timeoutMs: 1000, retries: 0 })
      assert.deepEqual(await send('GET', [reply(503, 'full')]), [503, 'full', 1])
    },
  },
  {
    has: 'class MeshProxy',
    get: ['MeshProxy'],
    proves: 'the body of a dropped 5xx response is cancelled before the retry',
    stubs: () => ({ fetch: async () => answers[calls.push('GET') - 1]() }),
    async run({ MeshProxy }, { assert }) {
      calls = []
      let cancelled = 0
      const open = new ReadableStream({ cancel() { cancelled++ } })
      answers = [() => new Response(open, { status: 503 }), reply(200, 'hello')]
      const res = await new MeshProxy().forward('GET', 'http://b/')
      assert.deepEqual([res.status, cancelled, calls.length], [200, 1, 2])
    },
  },
]
