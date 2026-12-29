import { setTimeout as sleep } from 'node:timers/promises'

const never = () => new Promise(() => {})
const deployed = { 'max-items': '50' }

/** A settings store in memory. `mode` is 'up', 'down' (each call rejects) or 'hung' (no call ever settles). */
function settingsStore(settings) {
  const s = {
    mode: 'up',
    revision: 1,
    settings,
    fetches: 0,
    write(key, value) { s.settings = { ...s.settings, [key]: value }; s.revision++ },
    answer: (value) => (s.mode === 'up' ? Promise.resolve(value) : s.mode === 'down' ? Promise.reject(new Error('store down')) : never()),
    version: () => s.answer(`r${s.revision}`),
    fetchAll() { s.fetches++; return s.answer(s.settings) },
  }
  return s
}

/** Time limits run 100 times faster, the poll runs when `tick` is called, and `clock.now` is the wall clock. */
function timers() {
  const clock = { now: 1_000 }
  const polls = []
  return {
    clock,
    tick: async () => { for (const poll of polls) poll(); await sleep(80) },
    Date: { now: () => clock.now },
    setInterval: (poll) => { polls.push(poll) },
    setTimeout: (fn, ms) => setTimeout(fn, ms / 100),
  }
}

/** Whether `work` settles soon: a call that hangs gives false instead of a case that runs out of time. */
const settles = (work) => Promise.race([work.then(() => true), sleep(1_000, false)])

const sketch = { has: 'class Configuration', get: ['Configuration'], stubs: timers }
const boot = { has: 'async function loadSettings', get: ['loadSettings'] }

/** Stand-ins for the boot example: a store with the given `read`, and the shipped file as `readFile` returns it. */
const bootStubs = (read) => {
  const readFile = async (_path, encoding) => {
    const bytes = Buffer.from(JSON.stringify(deployed))
    return encoding ? bytes.toString(encoding) : bytes
  }
  return {
    stubs: () => ({ store: { read }, readFile, AbortSignal: { timeout: (ms) => AbortSignal.timeout(ms / 100) } }),
    modules: { 'node:fs/promises': { readFile } },
  }
}

export default [
  {
    ...sketch,
    proves: 'the last-success time stands still while fetches fail or hang, and moves on each check that the store answers',
    async run({ Configuration }, { assert, stubs }) {
      const store = settingsStore({ 'max-items': '20' })
      const config = new Configuration(store, deployed)
      await config.start()
      assert.equal(config.lastSuccess, 1_000)
      stubs.clock.now = 31_000
      store.mode = 'down'
      await stubs.tick()
      assert.equal(config.lastSuccess, 1_000)
      store.mode = 'hung'
      await stubs.tick()
      assert.equal(config.lastSuccess, 1_000)
      store.mode = 'up'
      stubs.clock.now = 91_000
      await stubs.tick()
      assert.equal(config.lastSuccess, 91_000)
      assert.equal(store.fetches, 1, 'an unchanged store costs one version call and no fetch')
    },
  },
  {
    ...sketch,
    proves: 'a store that never answers does not block the start: the process boots on the fallback and takes the store value later',
    async run({ Configuration }, { assert, stubs }) {
      const store = settingsStore({ 'max-items': '20' })
      store.mode = 'hung'
      const config = new Configuration(store, deployed)
      assert.ok(await settles(config.start()), 'start() never ended')
      assert.equal(config.getNumber('max-items', 1), 50)
      store.mode = 'up'
      await stubs.tick()
      assert.equal(config.getNumber('max-items', 1), 20)
    },
  },
  {
    ...sketch,
    proves: 'a store that rejects at start gives the fallback, and a running copy keeps its cached value through an outage',
    async run({ Configuration }, { assert, stubs }) {
      const store = settingsStore({ 'max-items': '20' })
      store.mode = 'down'
      const cold = new Configuration(store, deployed)
      await cold.start()
      assert.equal(cold.getNumber('max-items', 1), 50)
      store.mode = 'up'
      await stubs.tick()
      store.mode = 'down'
      await stubs.tick()
      assert.equal(cold.getNumber('max-items', 1), 20)
    },
  },
  {
    ...sketch,
    proves: 'an edit reaches a running copy on the next poll, and an answer that comes after the time limit never replaces a newer value',
    async run({ Configuration }, { assert, stubs }) {
      const store = settingsStore({ 'max-items': '50' })
      const config = new Configuration(store, deployed)
      await config.start()
      store.write('max-items', '20')
      let late
      const { fetchAll } = store
      store.fetchAll = () => new Promise((resolve) => { late = () => resolve({ 'max-items': '20' }) })
      await stubs.tick()
      store.fetchAll = fetchAll
      store.write('max-items', '30')
      await stubs.tick()
      assert.equal(config.getNumber('max-items', 1), 30)
      late()
      await sleep(5)
      assert.equal(config.getNumber('max-items', 1), 30)
    },
  },
  {
    ...sketch,
    proves: 'a missing, blank or malformed value gives the default of the caller',
    async run({ Configuration }, { assert }) {
      const config = new Configuration(settingsStore({ blank: ' ', word: 'ten', zero: '0' }), {})
      await config.start()
      assert.deepEqual(['missing', 'blank', 'word', 'zero'].map((key) => config.getNumber(key, 7)), [7, 7, 7, 0])
    },
  },
  {
    ...boot,
    ...bootStubs(async () => { throw new Error('store down') }),
    proves: 'with the store down, the shipped file comes back as settings a caller can read',
    async run({ loadSettings }, { assert }) {
      assert.deepEqual(await loadSettings(), deployed)
    },
  },
  {
    ...boot,
    ...bootStubs((_prefix, { signal } = {}) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))),
    proves: 'with a store that never answers, the time limit ends the read and the shipped file is used',
    async run({ loadSettings }, { assert }) {
      const settings = loadSettings()
      assert.ok(await settles(settings), 'loadSettings() never ended')
      assert.deepEqual(await settings, deployed)
    },
  },
  {
    ...boot,
    ...bootStubs(async () => ({ 'max-items': '20' })),
    proves: 'with the store up, its values win over the shipped file',
    async run({ loadSettings }, { assert }) {
      assert.deepEqual(await loadSettings(), { 'max-items': '20' })
    },
  },
]
