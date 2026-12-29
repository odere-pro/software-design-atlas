/** Counts how often the expensive model load runs. */
const goblinStubs = () => {
  const s = { loads: 0 }
  s.loadModel = (name) => { s.loads += 1; return Object.freeze({ name }) }
  return s
}

export default [
  {
    has: 'const registry = new Map',
    proves: 'one registry holds prototypes of more than one class, and each clone keeps the class of its prototype',
    get: ['registry'],
    run({ registry }, { assert }) {
      const classes = [...registry.values()].map((p) => {
        const copy = p.clone()
        assert.notEqual(copy, p)
        assert.equal(copy.constructor, p.constructor)
        return copy.constructor
      })
      assert.ok(new Set(classes).size >= 2, `the registry holds ${new Set(classes).size} class`)
    },
  },
  {
    has: 'const registry = new Map',
    proves: 'the client copies a class registered later without a change, and an unknown name is refused by name',
    get: ['registry', 'copyOf'],
    run({ registry, copyOf }, { assert }) {
      class Late { moveBy() {} clone() { return new Late() } }
      registry.set('late', new Late())
      assert.ok(copyOf('late') instanceof Late)
      assert.notEqual(copyOf('late'), registry.get('late'))
      assert.throws(() => copyOf('missing'), /missing/)
    },
  },
  {
    has: 'const registry = new Map',
    proves: 'moving a clone leaves its prototype and a second clone where they were, and the style is shared',
    get: ['registry', 'copyOf'],
    run({ registry, copyOf }, { assert }) {
      for (const [name, prototype] of registry) {
        const before = JSON.stringify(prototype)
        const first = copyOf(name)
        const second = copyOf(name)
        first.moveBy(5, 7)
        assert.notEqual(JSON.stringify(first), before)
        assert.equal(JSON.stringify(prototype), before)
        assert.equal(JSON.stringify(second), before)
        assert.equal(first.style, prototype.style)
      }
    },
  },
  {
    has: 'class Goblin',
    proves: '50 goblins load the model once, share it, and one goblin picking up a sword arms no other',
    get: ['proto', 'wave'],
    stubs: goblinStubs,
    run({ proto, wave }, { assert, stubs }) {
      wave[0].loot.push('sword')
      assert.equal(stubs.loads, 1)
      assert.equal(wave.length, 50)
      assert.ok(wave.every((g) => g.model === proto.model))
      assert.deepEqual([proto, ...wave].filter((g) => g.loot.length > 0), [wave[0]])
    },
  },
]
