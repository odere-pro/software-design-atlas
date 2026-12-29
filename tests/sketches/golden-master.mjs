import path from 'node:path'

const MASTER = '__golden__/invoice.snap'
const RECEIVED = '__golden__/invoice.received'

/** The four file calls the sketch imports, over a map in memory. */
function disk() {
  const files = new Map()
  return {
    files,
    fs: {
      existsSync: (p) => files.has(path.normalize(p)),
      readFileSync: (p) => files.get(path.normalize(p)),
      writeFileSync: (p, text) => { files.set(path.normalize(p), text) },
      mkdirSync: () => {},
      rmSync: (p) => { files.delete(path.normalize(p)) },
    },
  }
}

/** One case with its own disk and environment; the `test` block of the sketch is not run. */
function golden(proves, check) {
  const { files, fs } = disk()
  const env = {}
  return {
    has: 'function assertGoldenMaster',
    proves,
    get: ['assertGoldenMaster'],
    stubs: () => ({ process: { env }, test: () => {} }),
    modules: { fs },
    run: ({ assertGoldenMaster }, { assert }) => check({ compare: (text) => assertGoldenMaster('invoice', text), files, env, assert }),
  }
}

export default [
  golden('a difference fails the test, keeps the master and saves the received output until the next run', ({ compare, files, assert }) => {
    compare('total 10.00')
    compare('total 10.00')
    assert.throws(() => compare('total 10.01'), /mismatch.*invoice\.received/)
    assert.equal(files.get(MASTER), 'total 10.00')
    assert.equal(files.get(RECEIVED), 'total 10.01')
    compare('total 10.00')
    assert.equal(files.has(RECEIVED), false)
  }),
  golden('an explicit approval replaces the master', ({ compare, files, env, assert }) => {
    compare('total 10.00')
    env.UPDATE_GOLDEN = '1'
    compare('total 10.01')
    assert.equal(files.get(MASTER), 'total 10.01')
  }),
  golden('CI writes no master, neither a missing one nor an update', ({ compare, files, env, assert }) => {
    env.CI = 'true'
    assert.throws(() => compare('total 10.00'), /CI must not write/)
    assert.equal(files.size, 0)
    files.set(MASTER, 'total 10.00')
    compare('total 10.00')
    env.UPDATE_GOLDEN = '1'
    assert.throws(() => compare('total 10.01'), /CI must not write/)
    assert.equal(files.get(MASTER), 'total 10.00')
  }),
]
