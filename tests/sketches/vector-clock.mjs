/** Small deterministic random source, so a failure repeats. */
const random = (seed = 11) => k => (seed = (seed * 48271) % 2147483647) % k

/** The true order of two versions: the set of write events each one has seen. */
function truth(a, b) {
  const aInB = [...a].every(e => b.has(e)), bInA = [...b].every(e => a.has(e))
  return aInB && bInA ? 'equal' : aInB ? 'before' : bInA ? 'after' : 'concurrent'
}
/** A replica for one key: it keeps the last count it issued. */
const replica = (tick, id) => ({
  issued: 0,
  write(read) {
    const clock = tick(read, id, this.issued)
    this.issued = clock[id]
    return clock
  },
})
const writer = { has: 'function tick(', get: ['tick', 'merge', 'compare'] }

export default [
  {
    has: 'let aAhead = false;',
    proves: 'compare names the ancestor, the descendant, the equal copy and the concurrent pair, also when an entry is missing from one clock',
    get: ['compare'],
    run({ compare }, { assert }) {
      const table = [
        [{ A: 1 }, { A: 1, B: 1 }, 'before'],
        [{ A: 1, B: 1 }, { A: 1 }, 'after'],
        [{ A: 1, B: 1 }, { A: 1, C: 1 }, 'concurrent'],
        [{ A: 1, B: 1 }, { B: 1, A: 1 }, 'equal'],
        [{ A: 2, B: 1 }, { A: 1, B: 3 }, 'concurrent'],
        [{}, { A: 1 }, 'before'],
        [{}, {}, 'equal'],
      ]
      for (const [a, b, want] of table) assert.equal(compare(a, b), want, `${JSON.stringify(a)} against ${JSON.stringify(b)}`)
    },
  },
  {
    ...writer,
    proves: 'when each writer owns its entry, compare agrees with the true history of every pair, through ticks and merges',
    run({ tick, merge, compare }, { assert }) {
      const rnd = random()
      const seen = { equal: 0, before: 0, after: 0, concurrent: 0 }
      for (let round = 0; round < 40; round++) {
        const versions = []
        // Each writer goes on from its own last version, and now and then merges one it has read.
        const last = Object.fromEntries(['A', 'B', 'C'].map(id => [id, { clock: {}, events: new Set() }]))
        for (let n = 0; n < 12; n++) {
          const id = 'ABC'[rnd(3)]
          let { clock, events } = last[id]
          if (versions.length && rnd(2)) {
            const read = versions[rnd(versions.length)]
            clock = merge(clock, read.clock)
            events = new Set([...events, ...read.events])
          }
          last[id] = { clock: tick(clock, id, last[id].clock[id] ?? 0), events: new Set([...events, n]) }
          versions.push(last[id])
        }
        for (const a of versions) for (const b of versions) {
          const want = truth(a.events, b.events)
          seen[want]++
          assert.equal(compare(a.clock, b.clock), want, `${JSON.stringify(a.clock)} against ${JSON.stringify(b.clock)}`)
        }
      }
      assert.ok(Object.values(seen).every(n => n > 0), 'every answer was needed')
    },
  },
  {
    ...writer,
    proves: 'the cart: two writes from one read are concurrent, and the merged write retires both siblings',
    run({ tick, merge, compare }, { assert }) {
      const a = replica(tick, 'A'), b = replica(tick, 'B'), c = replica(tick, 'C')
      const v1 = a.write({})
      const phone = b.write(v1), laptop = c.write(v1)
      assert.deepEqual([v1, phone, laptop], [{ A: 1 }, { A: 1, B: 1 }, { A: 1, C: 1 }])
      assert.equal(compare(phone, laptop), 'concurrent')
      const merged = a.write(merge(phone, laptop))
      assert.deepEqual(merged, { A: 2, B: 1, C: 1 })
      for (const old of [v1, phone, laptop]) assert.equal(compare(old, merged), 'before')
    },
  },
  {
    ...writer,
    proves: 'a write without the clock its client read never drops or replaces a version unseen: its replica makes the client read again, and any other replica keeps both',
    run({ tick, compare }, { assert }) {
      const a = replica(tick, 'A'), b = replica(tick, 'B'), c = replica(tick, 'C')
      const stored = b.write(a.write({}))
      for (const r of [a, b]) assert.throws(() => r.write({}), /read again/)
      assert.equal(compare(c.write({}), stored), 'concurrent')
    },
  },
  {
    ...writer,
    proves: 'two clients that read the same version and write through one server: the second must read again, and then both writes are kept',
    run({ tick, compare }, { assert }) {
      const a = replica(tick, 'A'), b = replica(tick, 'B')
      const read = a.write({})
      const phone = b.write(read)
      assert.throws(() => b.write(read), /read again/, `the second write from ${JSON.stringify(read)} hides ${JSON.stringify(phone)}`)
      const laptop = b.write(phone)
      assert.deepEqual([phone, laptop], [{ A: 1, B: 1 }, { A: 1, B: 2 }])
      assert.equal(compare(phone, laptop), 'before', 'the second write has seen the first')
    },
  },
  {
    ...writer,
    proves: 'a replica that lost its counter issues no used count, and a new ID lets it write again',
    run({ tick, compare }, { assert }) {
      const b = replica(tick, 'B')
      const v2 = b.write(b.write({}))
      assert.throws(() => replica(tick, 'B').write(v2), /new ID/)
      assert.equal(compare(v2, replica(tick, 'B2').write(v2)), 'before')
    },
  },
  {
    ...writer,
    proves: 'through three servers with many clients, stale reads and empty clocks, compare agrees with the true history of every pair of accepted writes',
    run({ tick, merge, compare }, { assert }) {
      const rnd = random(23)
      let refused = 0
      for (let round = 0; round < 60; round++) {
        const servers = ['A', 'B', 'C'].map(id => replica(tick, id)), versions = []
        for (let n = 0; n < 14; n++) {
          let clock = {}, events = new Set()
          for (let k = rnd(4); k > 0 && versions.length; k--) {
            const read = versions[rnd(versions.length)]
            clock = merge(clock, read.clock)
            events = new Set([...events, ...read.events])
          }
          try {
            versions.push({ clock: servers[rnd(3)].write(clock), events: new Set([...events, n]) })
          } catch { refused++ }
        }
        for (const a of versions) for (const b of versions) {
          assert.equal(compare(a.clock, b.clock), truth(a.events, b.events), `${JSON.stringify(a.clock)} against ${JSON.stringify(b.clock)}`)
        }
      }
      assert.ok(refused > 0, 'some reads were stale')
    },
  },
]
