/** Who reacts to a breaking change of one context's interface, read from the map the sketch declares. */
const has = 'function mustReact'
const get = ['mustReact']

export default [
  {
    has,
    get,
    proves: 'an anticorruption layer absorbs a breaking interface change, and a conformist adapts its own code',
    run: ({ mustReact }, { assert }) => {
      const expected = [
        { who: 'Billing', translated: true },
        { who: 'Reporting', translated: false },
      ]
      assert.deepEqual(mustReact('Legacy'), expected)
      assert.deepEqual(mustReact('Legacy'), expected, 'a second call gives the same answer')
    },
  },
  {
    has,
    get,
    proves: 'consumers of a contract or an open host service adapt when that interface breaks',
    run: ({ mustReact }, { assert }) => {
      assert.deepEqual(mustReact('Sales'), [
        { who: 'Billing', translated: false },
        { who: 'Shipping', translated: false },
      ])
    },
  },
  {
    has,
    get,
    proves: 'a separate-ways line, a context with no downstream and an unknown name reach nobody',
    run: ({ mustReact }, { assert }) => {
      for (const name of ['Shipping', 'Reporting', 'Billing', 'Unknown']) assert.deepEqual(mustReact(name), [])
    },
  },
]
