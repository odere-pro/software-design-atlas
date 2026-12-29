import http from 'node:http'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

let proxy
let remotePort
let calls = 0
let answers = []
const ok = () => new Response('hello', { status: 200 })
// The headers arrive, then the body read fails, as when the 2 s timeout fires during the body.
const cutBody = () => ({ status: 200, headers: new Headers(), arrayBuffer: async () => { throw new Error('timeout in the body') } })

export default [
  {
    has: 'const REMOTE = "backend.internal:8443"',
    proves: 'a failure while the body is read is retried on a safe call and answered with 502 on a write',
    modules: {
      // The sketch's own server, never bound to its port 9000.
      'node:http': { createServer: handler => { proxy = http.createServer(handler); return { listen() {} } } },
    },
    stubs: () => ({ fetch: async () => answers[calls++]() }),
    async run(_, { assert }) {
      await new Promise(r => proxy.listen(0, '127.0.0.1', r))
      const send = async (method, list) => {
        calls = 0
        answers = list
        const res = await fetch(`http://127.0.0.1:${proxy.address().port}/x`,
          { method, body: method === 'POST' ? 'pay' : undefined, signal: AbortSignal.timeout(3000) })
        return [res.status, await res.text(), calls]
      }
      const down = 'ambassador: upstream unreachable'
      try {
        assert.deepEqual(await send('GET', [ok]), [200, 'hello', 1])
        assert.deepEqual(await send('GET', [cutBody, ok]), [200, 'hello', 2])
        assert.deepEqual(await send('GET', [cutBody, cutBody, cutBody]), [502, down, 3])
        assert.deepEqual(await send('POST', [cutBody]), [502, down, 1])
      } finally { proxy.closeAllConnections(); proxy.close() }
    },
  },
  {
    has: 'const REMOTE = "backend.internal:8443"',
    proves: 'an app that aborts its upload sends nothing upstream, and the proxy still serves the next call',
    modules: {
      'node:http': { createServer: handler => { proxy = http.createServer(handler); return { listen() {} } } },
    },
    stubs: () => ({ fetch: async () => answers[calls++]() }),
    async run(_, { assert }) {
      calls = 0
      answers = [ok]
      await new Promise(r => proxy.listen(0, '127.0.0.1', r))
      const { port } = proxy.address()
      try {
        const arrived = new Promise(r => proxy.once('request', r))
        const app = net.connect(port, '127.0.0.1', () =>
          app.write('POST /x HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc'))
        await arrived
        app.destroy()
        await sleep(100)
        assert.equal(calls, 0)
        const res = await fetch(`http://127.0.0.1:${port}/x`, { signal: AbortSignal.timeout(3000) })
        assert.deepEqual([res.status, await res.text()], [200, 'hello'])
      } finally { proxy.closeAllConnections(); proxy.close() }
    },
  },
  {
    has: 'const REMOTE = "backend.internal:8443"',
    proves: 'the app gets the bytes, the cookies, the redirect and the type that the dependency sent',
    modules: {
      'node:http': { createServer: handler => { proxy = http.createServer(handler); return { listen() {} } } },
    },
    // The real fetch, sent to a local server in place of the remote one.
    stubs: () => ({ fetch: (url, options) => fetch(`http://127.0.0.1:${remotePort}${new URL(url).pathname}`, options) }),
    async run(_, { assert }) {
      const bytes = Buffer.from([0x89, 0x50, 0xff, 0x00, 0xfe])
      let asked
      const remote = http.createServer((q, a) => {
        asked = q.headers
        if (q.url === '/old') return a.writeHead(302, { location: '/new' }).end()
        a.writeHead(200, { 'content-type': 'image/png', 'content-encoding': 'gzip', 'set-cookie': ['a=1', 'b=2'] })
        a.end(gzipSync(bytes))
      })
      await new Promise(r => remote.listen(0, '127.0.0.1', r))
      remotePort = remote.address().port
      await new Promise(r => proxy.listen(0, '127.0.0.1', r))
      const get = path => fetch(`http://127.0.0.1:${proxy.address().port}${path}`,
        { redirect: 'manual', headers: { 'accept-encoding': 'x-unknown' }, signal: AbortSignal.timeout(3000) })
      try {
        const image = await get('/image')
        assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes)
        assert.equal(image.headers.get('content-type'), 'image/png')
        assert.equal(image.headers.get('content-encoding'), null)
        assert.deepEqual(image.headers.getSetCookie(), ['a=1', 'b=2'])
        assert.doesNotMatch(asked['accept-encoding'], /x-unknown/) // else fetch could not decode the answer
        const moved = await get('/old')
        assert.deepEqual([moved.status, moved.headers.get('location')], [302, '/new'])
      } finally {
        for (const s of [proxy, remote]) { s.closeAllConnections(); s.close() }
      }
    },
  },
]
