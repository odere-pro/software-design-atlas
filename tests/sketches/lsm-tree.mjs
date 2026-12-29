const has = 'class LsmTree'
const get = ['LsmTree']
/** Writes enough other keys to flush the memtable once. */
const fill = (db, tag) => { for (let i = 0; i < 1000; i++) db.set(`${tag}${i}`, 'x') }

const inFiles = 'file.bloom.mightContain(key)'
const file = (rows, reads) => ({
  bloom: { mightContain: (k) => k in rows },
  find: (k) => (reads.push(k), rows[k]),
})

export default [
  {
    has, get,
    proves: 'an empty store reads a key as absent',
    run: ({ LsmTree }, { assert }) => assert.equal(new LsmTree().get('a'), null),
  },
  {
    has, get,
    proves: 'the newest value wins across flushes, and a delete hides a value in an older file',
    run({ LsmTree }, { assert }) {
      const db = new LsmTree()
      db.set('a', 'old')
      fill(db, 'p')
      assert.equal(db.get('a'), 'old')
      db.set('a', 'new')
      fill(db, 'q')
      assert.equal(db.get('a'), 'new')
      db.delete('a')
      assert.equal(db.get('a'), null)
      fill(db, 'r')
      assert.equal(db.get('a'), null)
    },
  },
  {
    has, get,
    proves: 'a flushed file is sorted by key although the writes were not',
    run({ LsmTree }, { assert }) {
      const db = new LsmTree()
      for (let i = 999; i >= 0; i--) db.set(String(i), 'x')
      const keys = [...db.sstables[0].keys()]
      assert.equal(keys.length, 1000)
      assert.deepEqual(keys, [...keys].sort())
    },
  },
  {
    has: inFiles,
    get: ['get'],
    proves: 'a read skips files whose filter lacks the key, and a tombstone in a newer file hides an older value',
    stubs() {
      const reads = []
      return {
        reads,
        memtable: new Map([['m', { value: 'mem' }]]),
        sstablesNewestFirst: [file({ gone: { tombstone: true } }, reads), file({ gone: { value: 'old' }, k: { value: 'v' } }, reads)],
      }
    },
    run({ get: read }, { assert, stubs }) {
      assert.equal(read('m'), 'mem')
      assert.equal(read('none'), undefined)
      assert.deepEqual(stubs.reads, [])
      assert.equal(read('k'), 'v')
      assert.deepEqual(stubs.reads, ['k'])
      assert.equal(read('gone'), undefined)
    },
  },
]
