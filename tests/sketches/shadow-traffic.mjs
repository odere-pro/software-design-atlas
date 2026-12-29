import { setTimeout as sleep } from 'node:timers/promises'

const has = 'function withShadow'
const get = ['withShadow']
const stubs = () => { const seen = []; return { seen, record: (a, b) => seen.push([a, b]) } }
const post = () => new Request('https://shop.test/search', { method: 'POST', body: 'q=boots' })

export default [
  {
    has, get, stubs,
    proves: 'the user gets the primary answer, and the shadow gets the marked body and both answers are recorded',
    async run({ withShadow }, { assert, stubs: { seen } }) {
      let mark, body
      const h = withShadow(async r => new Response(`v1 ${await r.text()}`),
        async r => { mark = r.headers.get('x-shadow'); body = await r.text(); return new Response('v2') }, 1)
      assert.equal(await (await h(post())).text(), 'v1 q=boots')
      await sleep(20)
      assert.deepEqual([mark, body, seen.length], ['1', 'q=boots', 1])
      assert.deepEqual([await seen[0][0].text(), await seen[0][1].text()], ['v1 q=boots', 'v2'])
    },
  },
  {
    has, get, stubs,
    proves: 'a shadow that hangs is given up after the timeout, and the user has the whole answer long before',
    async run({ withShadow }, { assert, stubs: { seen } }) {
      let gaveUp = false
      const hang = r => new Promise((_, no) => r.signal.addEventListener('abort', () => { gaveUp = true; no(r.signal.reason) }))
      const h = withShadow(async () => new Response('v1'), hang, 1, 40)
      const t0 = Date.now()
      assert.equal(await (await h(post())).text(), 'v1')
      assert.ok(Date.now() - t0 < 35, 'the user waited for the shadow')
      await sleep(120)
      assert.ok(gaveUp, 'the copy is still in flight after its timeout')
      assert.equal(seen.length, 0)
    },
  },
  {
    has, get, stubs,
    proves: 'a shadow that throws or rejects does not reach the user',
    async run({ withShadow }, { assert }) {
      for (const bad of [() => { throw new Error('sync') }, async () => { throw new Error('async') }]) {
        assert.equal(await (await withShadow(async () => new Response('v1'), bad, 1)(post())).text(), 'v1')
      }
      await sleep(10)
    },
  },
  {
    has, get, stubs,
    proves: 'a primary that fails reports its error and sends no copy, and a rate of 0 sends none',
    async run({ withShadow }, { assert }) {
      let copies = 0
      const shadow = async () => { copies++; return new Response('v2') }
      await assert.rejects(withShadow(async () => { throw new Error('v1 down') }, shadow, 1)(post()), /v1 down/)
      await withShadow(async () => new Response('v1'), shadow, 0)(post())
      await sleep(10)
      assert.equal(copies, 0)
    },
  },
]
