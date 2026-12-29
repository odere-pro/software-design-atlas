import { EventEmitter } from 'node:events'

let handler
/** Open the stream with this URL and these headers; `body` collects what the server writes. */
const open = (url, headers = {}) => {
  const res = Object.assign(new EventEmitter(), {
    body: '', writableLength: 0, writeHead() {}, flushHeaders() {}, write(s) { this.body += s },
  })
  handler({ url, headers }, res)
  const ids = () => [...res.body.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]))
  return { ids, close: () => res.emit('close') }
}

export default [
  {
    has: 'text/event-stream", "Cache-Control"',
    proves: 'missed events are replayed after a browser retry and after a new EventSource with the last id in its URL',
    get: ['publish'],
    modules: { 'node:http': { createServer: (h) => { handler = h; return { listen() {} } } } },
    stubs: () => ({ setInterval() {}, clearInterval() {} }),
    run({ publish }, { assert }) {
      for (const d of ['a', 'b', 'c']) publish(d)
      const ids = (...request) => { const s = open(...request); s.close(); return s.ids() }
      assert.deepEqual(ids('/stream?last='), [], 'a first connect gets no backlog')
      assert.deepEqual(ids('/stream', { 'last-event-id': '1' }), [2, 3])
      assert.deepEqual(ids('/stream?last=2'), [3])
      assert.deepEqual(ids('//'), [], 'a path that is no URL does not end the process')
      assert.deepEqual(ids('/stream?last=1', { 'last-event-id': '2' }), [3], 'the header is newer than the URL')
    },
  },
]
