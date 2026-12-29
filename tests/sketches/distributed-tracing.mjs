import { EventEmitter } from 'node:events'

const HAS = 'async function onMessage(msg: Message)'
let spans = []
let middleware
// A stand-in for the OpenTelemetry API: it records each span and returns what the callback returns.
const api = {
  SpanStatusCode: { UNSET: 0, OK: 1, ERROR: 2 },
  context: { active: () => ({}) },
  propagation: {
    extract: (_, headers) => ({ parent: headers.traceparent }),
    inject: (_, carrier) => { carrier.traceparent = 'a1-02' },
  },
  trace: {
    getTracer: () => ({
      startActiveSpan(name, _options, parent, fn) {
        const span = {
          name, parent: parent.parent, status: 0, attributes: {}, errors: [], ended: 0,
          updateName(n) { span.name = n },
          setAttribute(k, v) { span.attributes[k] = v },
          setStatus(s) { span.status = s.code },
          recordException(e) { span.errors.push(e.message) },
          end() { span.ended++ },
        }
        spans.push(span)
        return fn(span)
      },
    }),
  },
}
const base = { has: HAS, modules: { '@opentelemetry/api': api } }
const app = { use: fn => { middleware = fn } }

export default [
  {
    ...base,
    proves: 'the consumer waits for the work, and a failed message ends its span as an error and is thrown on',
    get: ['publishOrderPlaced', 'onMessage'],
    stubs: () => {
      const sent = []
      const seen = []
      return {
        app, sent, seen,
        queue: { publish: async m => { sent.push(m) } },
        handle: async body => {
          await new Promise(r => setTimeout(r, 20))
          if (body === 'bad') throw new Error('boom')
          seen.push(body)
        },
      }
    },
    async run({ publishOrderPlaced, onMessage }, { assert, stubs }) {
      spans = []
      await publishOrderPlaced('one')
      await onMessage(stubs.sent[0])
      assert.deepEqual(stubs.seen, ['one'])
      await assert.rejects(onMessage({ body: 'bad', headers: {} }), /boom/)
      await onMessage({ body: 'no headers' })
      assert.deepEqual(spans.map(s => [s.parent, s.status, s.errors, s.ended]),
        [['a1-02', 0, [], 1], [undefined, 2, ['boom'], 1], [undefined, 0, [], 1]])
    },
  },
  {
    ...base,
    proves: 'an HTTP span ends once, also when the client leaves early, and a 5xx or a cut response is an error',
    stubs: () => ({ app, queue: {}, handle: async () => {} }),
    run(_, { assert }) {
      const call = (statusCode, headersSent, writableFinished) => {
        spans = []
        const res = Object.assign(new EventEmitter(), { statusCode, headersSent, writableFinished })
        middleware({ method: 'GET', headers: {}, route: { path: '/orders/:id' } }, res, () => {})
        if (writableFinished) res.emit('finish')
        res.emit('close')
        const [s] = spans
        return [s.name, s.attributes['http.response.status_code'], s.status, s.ended]
      }
      assert.deepEqual(call(200, true, true), ['GET /orders/:id', 200, 0, 1])
      assert.deepEqual(call(404, true, true), ['GET /orders/:id', 404, 0, 1])
      assert.deepEqual(call(503, true, true), ['GET /orders/:id', 503, 2, 1])
      assert.deepEqual(call(200, false, false), ['GET /orders/:id', undefined, 2, 1])
    },
  },
]
