const STOP = new Error('stop')

/** The operating system's side: each turn hands the loop one list of ready fds, then ends the endless loop. */
function world() {
  const closed = []
  const watched = []
  let turns = []
  return {
    closed,
    watched,
    plan: next => { turns = [...next] },
    demultiplex: fds => {
      watched.push(fds)
      if (turns.length === 0) throw STOP
      return turns.shift()
    },
    close: fd => { closed.push(fd) },
  }
}

const has = 'class Reactor'
const get = ['Reactor']
const stubs = () => {
  const os = world()
  return { os, demultiplex: os.demultiplex, close: os.close, console: { error() {} } }
}

export default [
  {
    has,
    proves: 'a handler that throws loses its own connection only: the same batch and later turns still run',
    get,
    stubs,
    async run({ Reactor }, { assert, stubs: { os } }) {
      const calls = []
      const loop = new Reactor()
      loop.register(1, () => { throw new Error('bad connection') })
      loop.register(2, fd => { calls.push(fd) })
      os.plan([[1, 2], [2]])
      assert.throws(() => loop.run(), STOP)
      assert.deepEqual(calls, [2, 2])
      assert.deepEqual(os.closed, [1])
      assert.deepEqual(os.watched, [[1, 2], [2], [2]])
    },
  },
  {
    has,
    proves: 'a source unregistered earlier in the same batch is skipped, and an empty reactor dispatches nothing',
    get,
    stubs,
    async run({ Reactor }, { assert, stubs: { os } }) {
      const empty = new Reactor()
      assert.throws(() => empty.run(), STOP)
      const calls = []
      const loop = new Reactor()
      loop.register(1, () => loop.unregister(2))
      loop.register(2, fd => { calls.push(fd) })
      os.plan([[1, 2]])
      assert.throws(() => loop.run(), STOP)
      assert.deepEqual(calls, [])
      assert.deepEqual(os.closed, [])
    },
  },
]
