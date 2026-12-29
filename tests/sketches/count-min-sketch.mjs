/** MurmurHash3, 32 bits, by its published algorithm. */
function murmur3(key, seed) {
  const b = Buffer.from(key)
  let h = seed >>> 0
  const mix = k => { k = Math.imul(k, 0xcc9e2d51); k = (k << 15) | (k >>> 17); return Math.imul(k, 0x1b873593) }
  let i = 0
  for (; i + 4 <= b.length; i += 4) { h ^= mix(b.readInt32LE(i)); h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0 }
  let k = 0
  for (let j = b.length - 1; j >= i; j--) k = (k << 8) | b[j]
  if (b.length > i) h ^= mix(k)
  h ^= b.length
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** FNV-1a, 32 bits: the weak hash this sketch once used, so a return to it fails on its collisions. */
const fnv1a = key => Buffer.from(key).reduce((h, b) => Math.imul(h ^ b, 0x01000193) >>> 0, 0x811c9dc5)

export default [
  {
    has: 'class CountMinSketch',
    proves: 'each row collides on its own, so depth lowers the error, and an estimate is never too low',
    get: ['CountMinSketch'],
    stubs: () => ({ murmur3, fnv1a }),
    run({ CountMinSketch }, { assert }) {
      assert.equal(murmur3('hello', 0), 0x248bfa47, 'the stand-in must be the real MurmurHash3')
      assert.equal(fnv1a('hello'), 0x4f9f2cab, 'the stand-in must be the real FNV-1a')
      const s = new CountMinSketch(1 << 12, 5)
      const first = new Map()
      let row0 = 0, everyRow = 0
      for (let i = 0; i < 20_000; i++) {
        const key = `user-${i}`
        const c = s.column(0, key)
        const other = first.get(c)
        if (other === undefined) { first.set(c, key); continue }
        row0++
        if ([1, 2, 3, 4].every(r => s.column(r, key) === s.column(r, other))) everyRow++
      }
      assert.ok(row0 > 10_000)
      assert.equal(everyRow, 0, `${everyRow} of ${row0} pairs that collide in row 0 collide in every row`)
      for (let i = 0; i < 2_000; i++) s.add(`user-${i}`, (i % 7) + 1)
      for (let i = 0; i < 2_000; i++) assert.ok(s.estimate(`user-${i}`) >= (i % 7) + 1)
    },
  },
]
