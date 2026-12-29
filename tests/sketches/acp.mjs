import { resolve, sep } from 'node:path'

const options = [
  { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
  { optionId: 'no', name: 'Reject', kind: 'reject_once' },
]

/** An agent, an editor and an rpc that log what the host does. `answers` replaces what the agent answers. */
function world(answers = {}) {
  const log = { requests: [], rendered: [], files: [], ended: [], errors: [], killed: false }
  const handlers = {}
  const agentAnswers = {
    initialize: () => ({ protocolVersion: 1, agentCapabilities: {}, authMethods: [{ id: 'login' }] }),
    'session/new': () => ({ sessionId: 's1' }),
    authenticate: () => ({}),
    'session/prompt': () => ({ stopReason: 'end_turn' }),
    ...answers,
  }
  return {
    log,
    handlers,
    resolve,
    sep,
    agentCommand: 'agent',
    workspaceRoot: '/work/app',
    userInput: 'fix it',
    spawn: () => ({ kill: () => (log.killed = true) }),
    jsonRpcOver: () => ({
      handle: (name, fn) => (handlers[name] = fn),
      request: async (name, params) => {
        log.requests.push([name, params])
        return agentAnswers[name]()
      },
    }),
    editor: {
      bufferOrDisk: (path) => log.files.push(['read', path]),
      applyToBuffer: (path) => log.files.push(['write', path]),
      askUser: async (_toolCall, offered) => offered?.[1],
      chooseLogin: async (methods) => methods[0],
      render: (update) => log.rendered.push(update),
      endTurn: (reason) => log.ended.push(reason),
      showError: (text) => log.errors.push(text),
    },
  }
}

const names = (log) => log.requests.map(([name]) => name)
const has = 'jsonRpcOver(agent.stdin'

export default [
  {
    has,
    proves: 'what the agent streams during a turn reaches the editor, and the stop reason ends the turn',
    stubs: world,
    run(_, { assert, stubs }) {
      const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }
      assert.ok(stubs.handlers['session/update'], 'no handler for session/update')
      stubs.handlers['session/update']({ sessionId: 's1', update })
      assert.deepEqual(stubs.log.rendered, [update])
      assert.deepEqual(stubs.log.ended, ['end_turn'])
    },
  },
  {
    has,
    proves: 'the person picks one of the options that the agent sent, and no choice returns cancelled',
    stubs: world,
    async run(_, { assert, stubs }) {
      const ask = stubs.handlers['session/request_permission']
      assert.deepEqual(await ask({ toolCall: {}, options }), { outcome: { outcome: 'selected', optionId: 'no' } })
      stubs.editor.askUser = async () => undefined
      assert.deepEqual(await ask({ toolCall: {}, options }), { outcome: { outcome: 'cancelled' } })
    },
  },
  {
    has,
    proves: 'a read or a write outside the workspace is refused, and one inside it goes through',
    stubs: world,
    async run(_, { assert, stubs }) {
      const read = async (path) => stubs.handlers['fs/read_text_file']({ path })
      const write = async (path) => stubs.handlers['fs/write_text_file']({ path, content: 'x' })
      for (const path of ['/etc/passwd', '/work/app/../secret', '/work/app-other/a.ts']) {
        await assert.rejects(read(path), `read ${path}`)
        await assert.rejects(write(path), `write ${path}`)
      }
      await read('/work/app/src/a.ts')
      await write('/work/app/b.ts')
      assert.deepEqual(stubs.log.files, [['read', '/work/app/src/a.ts'], ['write', '/work/app/b.ts']])
    },
  },
  {
    has,
    proves: 'an agent that requires a login gets one, and the session then opens',
    stubs: () => {
      let calls = 0
      return world({
        'session/new': () => {
          if (calls++ === 0) throw Object.assign(new Error('Authentication required'), { code: -32000 })
          return { sessionId: 's2' }
        },
      })
    },
    run(_, { assert, stubs }) {
      assert.deepEqual(names(stubs.log), ['initialize', 'session/new', 'authenticate', 'session/new', 'session/prompt'])
      assert.deepEqual(stubs.log.requests[2][1], { methodId: 'login' })
      assert.equal(stubs.log.requests[4][1].sessionId, 's2')
    },
  },
  {
    has,
    proves: 'an agent that answers with another protocol version is stopped, and the person is told',
    stubs: () => world({ initialize: () => ({ protocolVersion: 2, authMethods: [] }) }),
    run(_, { assert, stubs }) {
      assert.equal(stubs.log.killed, true)
      assert.equal(stubs.log.errors.length, 1)
      assert.deepEqual(names(stubs.log), ['initialize'])
    },
  },
]
