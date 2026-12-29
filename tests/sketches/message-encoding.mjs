const S = (name, dflt) => ({ name, dflt })
const v1 = [S('order_id'), S('sku')]
const v2 = [S('order_id'), S('sku'), S('currency', 'USD')]
const renamed = [S('order_id'), S('product_ref')]

// Avro's rules in small: the bytes hold values in the writer's order and no names; fields match by
// name; a field the reader lacks is skipped, one the writer lacks takes the default or is an error.
const encode = (schema, o) => Buffer.from(schema.map(f => o[f.name]).join('\0'))
const decode = (writer, reader, bytes) => {
  const vals = bytes.toString().split('\0')
  return Object.fromEntries(reader.map(f => {
    const i = writer.findIndex(w => w.name === f.name)
    if (i < 0 && f.dflt === undefined) throw new Error(`no value or default for ${f.name}`)
    return [f.name, i < 0 ? f.dflt : vals[i]]
  }))
}

function world(writer, reader) {
  const w = {
    ids: new Map([[1, v1], [2, v2], [3, renamed]]), down: false, sent: [], done: [], log: [],
    PoisonMessage: class PoisonMessage extends Error {},
    ORDER_PLACED_SCHEMA: writer, READER_SCHEMA: reader, encode, decode, correlationId: 'c-1',
    event: { order_id: 'o1', sku: 'SKU-7', currency: 'EUR', product_ref: 'p9' },
    process: async e => { w.done.push(e) },
    producer: { send: async m => { w.log.push('send'); w.sent.push(m) } },
    registry: {
      async register(_subject, schema, opts) { w.log.push(opts.compatibility); return [...w.ids].find(([, s]) => s === schema)[0] },
      async get(id) {
        if (w.down) throw new Error('registry down')
        if (!w.ids.has(id)) throw new Error('unknown schema id')
        return w.ids.get(id)
      },
    },
  }
  return w
}
const has = 'async function handle(msg: Message)'
const get = ['handle']

export default [
  {
    has: 'message OrderPlaced {',
    notRun: 'Protocol Buffers definitions need protoc and a parser, and the repo installs neither; checked by hand with protoc 33.3',
  },
  {
    has,
    get,
    proves: 'the schema is registered before the send, and an old reader decodes the new message with the writer schema',
    stubs: () => world(v2, v1),
    async run({ handle }, { assert, stubs }) {
      assert.deepEqual(stubs.log, ['FULL', 'send'])
      const [m] = stubs.sent
      assert.equal(m.headers['schema-id'], '2', 'the id is readable without the body')
      await handle(m)
      await handle({ ...m, headers: { 'schema-id': Buffer.from('2') } }) // Kafka clients hand headers over as bytes
      assert.deepEqual(stubs.done, Array(2).fill({ order_id: 'o1', sku: 'SKU-7' }))
    },
  },
  {
    has,
    get,
    proves: 'a new reader takes the default for an old message, and a rename fails instead of reading a wrong value',
    stubs: () => world(v1, v2),
    async run({ handle }, { assert, stubs }) {
      await handle(stubs.sent[0])
      assert.deepEqual(stubs.done, [{ order_id: 'o1', sku: 'SKU-7', currency: 'USD' }])
      await assert.rejects(handle({ headers: { 'schema-id': '3' }, value: encode(renamed, stubs.event) }), /no value or default for sku/)
      assert.equal(stubs.done.length, 1)
    },
  },
  {
    has,
    get,
    proves: 'a missing or unknown schema id never reaches the handler, and only a missing one is called poison',
    stubs: () => world(v2, v1),
    async run({ handle }, { assert, stubs }) {
      const { value } = stubs.sent[0]
      await assert.rejects(handle({ headers: {}, value }), stubs.PoisonMessage)
      await assert.rejects(handle({ headers: { 'schema-id': '99' }, value }), /unknown schema id/)
      assert.deepEqual(stubs.done, [])
    },
  },
  {
    has,
    get,
    proves: 'a message with no headers at all is a poison message too, not a type error',
    stubs: () => world(v2, v1),
    async run({ handle }, { assert, stubs }) {
      // Some Kafka clients leave `headers` undefined when the record has none.
      const e = await handle({ value: stubs.sent[0].value }).then(() => null, x => x)
      assert.ok(e instanceof stubs.PoisonMessage, `threw ${e?.name}: ${e?.message}`)
    },
  },
  {
    has,
    get,
    proves: 'with the registry down, a consumer without the cache stops, and the message is not called poison',
    stubs: () => world(v2, v1),
    async run({ handle }, { assert, stubs }) {
      stubs.down = true
      await assert.rejects(handle(stubs.sent[0]), e => /registry down/.test(e.message) && !(e instanceof stubs.PoisonMessage))
      assert.deepEqual(stubs.done, [])
    },
  },
]
