import http from 'node:http'
import net from 'node:net'

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)))
const raw = (port, target) => new Promise((resolve, reject) => {
  const c = net.connect(port, '127.0.0.1', () => c.write(`GET ${target} HTTP/1.1\r\nHost: shop.example\r\nConnection: close\r\n\r\n`))
  let b = ''
  c.on('data', d => { b += d }).on('end', () => resolve(b)).on('error', reject)
})

const dialled = []
let proxy, poolPort
export default [
  {
    has: 'const backends = ["http://10.0.0.1:8080"',
    proves: 'a client reaches only the pool, whatever request target it sends',
    modules: {
      'node:http': {
        // The sketch's own server, never bound to its port 8080; its calls out go to one local backend.
        createServer: handler => { proxy = http.createServer(handler); return { listen() {} } },
        request(target, options, onResponse) {
          const to = new URL(target)
          dialled.push(to.host)
          return http.request({ host: '127.0.0.1', port: poolPort, path: to.pathname + to.search, ...options }, onResponse)
        },
      },
    },
    async run(_, { assert }) {
      const pool = http.createServer((q, a) => a.end(`${q.headers.host} ${q.url}`))
      poolPort = await listen(pool)
      const port = await listen(proxy)
      try {
        assert.match(await raw(port, '/a?b=1'), /200 OK[\s\S]*shop\.example \/a\?b=1/)
        await raw(port, '/c')
        assert.deepEqual(dialled, ['10.0.0.1:8080', '10.0.0.2:8080'])
        for (const t of ['http://10.9.9.9/x', '//10.9.9.9/x']) {
          const answer = await raw(port, t)
          assert.deepEqual(dialled.slice(2), [], `${t} was sent on`)
          assert.match(answer, /^HTTP\/1\.1 400/)
        }
      } finally { proxy.close(); pool.close() }
    },
  },
  {
    has: 'const backends = ["http://10.0.0.1:8080"',
    proves: 'a client that leaves early ends the backend request, before and during the response, and a dead backend gives 502',
    modules: {
      'node:http': {
        createServer: handler => { proxy = http.createServer(handler); return { listen() {} } },
        request: (target, options, onResponse) =>
          http.request({ host: '127.0.0.1', port: poolPort, ...options }, onResponse),
      },
    },
    async run(_, { assert }) {
      let arrived
      const pool = http.createServer((q, a) => {
        if (q.url === '/stream') a.write('first part') // then nothing more
        arrived(new Promise(r => a.on('close', () => r('closed'))))
      })
      poolPort = await listen(pool)
      const port = await listen(proxy)
      try {
        for (const path of ['/silent', '/stream']) {
          const seen = new Promise(r => { arrived = p => r({ closed: p }) })
          const client = net.connect(port, '127.0.0.1', () => client.write(`GET ${path} HTTP/1.1\r\nHost: shop.example\r\n\r\n`))
          client.on('error', () => {})
          const { closed } = await seen
          if (path === '/stream') await new Promise(r => client.once('data', r))
          client.destroy()
          const end = await Promise.race([closed, new Promise(r => setTimeout(r, 1000, 'still open'))])
          assert.equal(end, 'closed', `${path}: the backend request outlived the client`)
        }
        pool.closeAllConnections()
        await new Promise(r => pool.close(r))
        assert.match(await raw(port, '/a'), /^HTTP\/1\.1 502/)
      } finally { proxy.closeAllConnections(); proxy.close(); pool.closeAllConnections(); pool.close() }
    },
  },
  {
    has: 'const backends = ["http://10.0.0.1:8080"',
    proves: 'a client cannot make the proxy drop Host or the body framing by naming them in Connection',
    modules: {
      'node:http': {
        createServer: handler => { proxy = http.createServer(handler); return { listen() {} } },
        request: (target, options, onResponse) =>
          http.request({ host: '127.0.0.1', port: poolPort, ...options }, onResponse),
      },
    },
    async run(_, { assert }) {
      const seen = []
      const pool = http.createServer(async (q, a) => {
        let body = ''
        for await (const c of q) body += c
        seen.push([q.url, q.headers.host, body, q.headers['x-hop']])
        a.end('ok')
      })
      poolPort = await listen(pool)
      const port = await listen(proxy)
      const inner = 'GET /smuggled HTTP/1.1\r\nHost: evil\r\n\r\n'
      const send = (path, headers, body) => new Promise((resolve, reject) => {
        const c = net.connect(port, '127.0.0.1', () =>
          c.write(`GET ${path} HTTP/1.1\r\nHost: shop.example\r\n${headers}\r\n\r\n${body}`))
        c.on('data', () => {}).on('end', resolve).on('error', reject)
      })
      try {
        await send('/length', `Connection: close, Content-Length\r\nContent-Length: ${inner.length}`, inner)
        await send('/chunked', 'Connection: close, transfer-encoding\r\nTransfer-Encoding: chunked',
          `${inner.length.toString(16)}\r\n${inner}\r\n0\r\n\r\n`)
        await send('/host', 'Connection: close, HOST, x-hop\r\nX-Hop: 1', '')
        assert.deepEqual(seen, [
          ['/length', 'shop.example', inner, undefined],
          ['/chunked', 'shop.example', inner, undefined],
          ['/host', 'shop.example', '', undefined],
        ])
      } finally { for (const s of [proxy, pool]) { s.closeAllConnections(); s.close() } }
    },
  },
  {
    has: 'const backends = ["http://10.0.0.1:8080"',
    proves: 'a request that announces a trailer is answered and does not stop the proxy',
    modules: {
      'node:http': {
        createServer: handler => { proxy = http.createServer(handler); return { listen() {} } },
        request: (target, options, onResponse) =>
          http.request({ host: '127.0.0.1', port: poolPort, ...options }, onResponse),
      },
    },
    async run(_, { assert }) {
      const pool = http.createServer((q, a) => a.end(`trailer: ${q.headers.trailer}`))
      poolPort = await listen(pool)
      // The sketch's handler runs in a try here, so a throw fails the case and not the runner.
      let thrown = null
      const [handler] = proxy.listeners('request')
      proxy.removeAllListeners('request')
      proxy.on('request', (q, a) => { try { handler(q, a) } catch (e) { thrown = e; a.destroy() } })
      const port = await listen(proxy)
      try {
        const answer = await new Promise(resolve => {
          let b = ''
          const c = net.connect(port, '127.0.0.1', () =>
            c.write('GET /a HTTP/1.1\r\nHost: shop.example\r\nTrailer: X-Sum\r\nConnection: close\r\n\r\n'))
          c.on('data', d => { b += d }).on('close', () => resolve(b)).on('error', () => {})
        })
        assert.equal(thrown, null)
        assert.match(answer, /200 OK[\s\S]*trailer: undefined/)
      } finally { for (const s of [proxy, pool]) { s.closeAllConnections(); s.close() } }
    },
  },
]
