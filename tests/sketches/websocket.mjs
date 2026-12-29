import { EventEmitter } from 'node:events'

let wss
class Server extends EventEmitter {
  clients = new Set()
  constructor() { super(); wss = this }
}
class Socket extends EventEmitter {
  static OPEN = 1
  readyState = 1
  bufferedAmount = 0
  sent = []
  send(data) { this.sent.push(data) }
}
const join = (room) => {
  const ws = new Socket()
  wss.emit('connection', ws, { url: `/?room=${room}` })
  return ws
}

export default [
  {
    has: 'new WebSocketServer({ port: 8080 })',
    proves: 'a bad frame from one client does not end the process, and the room still gets messages',
    modules: { ws: { WebSocketServer: Server, WebSocket: Socket } },
    stubs: () => ({ setInterval() {}, console: { error() {} } }),
    run(_, { assert }) {
      const [ana, raj, bad] = [join('a'), join('a'), join('a')]
      // ws emits 'error' for an invalid frame, then 'close'; an 'error' with no listener throws.
      assert.doesNotThrow(() => bad.emit('error', new RangeError('Invalid WebSocket frame')))
      bad.emit('close')
      ana.emit('message', 'hi', false)
      assert.deepEqual([ana.sent, raj.sent, bad.sent], [[], ['hi'], []])
    },
  },
]
