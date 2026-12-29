const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' })

function shippingStubs() {
  const rows = new Map()
  const fault = { down: false }
  const on = {}
  const routes = {}
  class ShipmentStore {
    async create(row) {
      if (fault.down) throw new Error('store down')
      if (rows.has(row.orderId)) throw duplicate
      rows.set(row.orderId, row)
    }
    async find(id) { return rows.get(id) ?? null }
  }
  return {
    ShipmentStore,
    broker: { subscribe: (name, handler) => { on[name] = handler } },
    app: { get: (path, handler) => { routes[path] = handler } },
    isDuplicateKey: e => e === duplicate,
    seen: { rows, fault, on, routes },
  }
}

const event = { orderId: 'o1', address: 'Main St 1', weight: 2, price: 60 }

/** The first lines of the sketch read another store and call the chain; the stand-ins only answer. */
function shortcutStubs() {
  const rows = new Map()
  const seen = { rows, labels: new Map(), outbox: [], quotes: 0, commitFails: 0 }
  return {
    orderId: 'o0',
    parcel: {},
    ordersDb: { query: async () => [] },
    pricing: { quote: async () => { seen.quotes++; return 1 } },
    carrier: {
      async buyLabel(parcel, options) {
        const key = options?.idempotencyKey ?? `none-${seen.labels.size}`
        if (!seen.labels.has(key)) seen.labels.set(key, { id: `label-${key}`, eta: 'Friday', parcel })
        return seen.labels.get(key)
      },
    },
    shipments: {
      find: async id => rows.get(id) ?? null,
      /** Row changes and outbox rows are kept only when the whole body and the commit succeed. */
      async transaction(body) {
        const changes = []
        const events = []
        await body({
          async markReady(id, fields) {
            if (rows.get(id)?.state !== 'pending') return false
            changes.push([id, { ...rows.get(id), ...fields, state: 'ready' }])
            return true
          },
          outbox: { add: async (name, payload) => { events.push([name, payload]) } },
        })
        if (seen.commitFails-- > 0) throw new Error('store down')
        for (const [id, row] of changes) rows.set(id, row)
        seen.outbox.push(...events)
      },
    },
    broker: { publish: async () => { throw new Error('published outside the transaction') } },
    seen,
  }
}

export default [
  {
    has: 'broker.subscribe("OrderPlaced"',
    proves: 'one event stored twice makes one shipment with its own copy of the fields, and a store failure is not hidden',
    stubs: shippingStubs,
    async run(_, { assert, stubs: { seen } }) {
      await seen.on.OrderPlaced(event)
      await seen.on.OrderPlaced(event)
      assert.deepEqual([...seen.rows.values()], [{ ...event, state: 'pending' }])
      seen.fault.down = true
      await assert.rejects(seen.on.OrderPlaced({ ...event, orderId: 'o2' }), /store down/)
    },
  },
  {
    has: 'ordersDb.query',
    proves: 'a label is bought from the local copy, and the new state and its event are stored together',
    get: ['buyLabel'],
    stubs: shortcutStubs,
    async run({ buyLabel }, { assert, stubs: { seen } }) {
      seen.labels.clear()
      seen.quotes = 0
      await assert.rejects(buyLabel('o1'))
      assert.equal(seen.labels.size, 0)
      seen.rows.set('o1', { ...event, state: 'pending' })
      await buyLabel('o1')
      assert.deepEqual(seen.labels.get('o1').parcel, { address: 'Main St 1', weight: 2, declaredValue: 60 })
      assert.deepEqual(seen.rows.get('o1'), { ...event, state: 'ready', labelId: 'label-o1', eta: 'Friday' })
      assert.deepEqual(seen.outbox, [['ShipmentReady', { orderId: 'o1', labelId: 'label-o1' }]])
      assert.equal(seen.quotes, 0)
    },
  },
  {
    has: 'ordersDb.query',
    proves: 'a failed commit leaves the shipment pending, and later runs buy no second label and add no second event',
    get: ['buyLabel'],
    stubs: shortcutStubs,
    async run({ buyLabel }, { assert, stubs: { seen } }) {
      seen.labels.clear()
      seen.rows.set('o1', { ...event, state: 'pending' })
      seen.commitFails = 1
      await assert.rejects(buyLabel('o1'), /store down/)
      assert.equal(seen.rows.get('o1').state, 'pending')
      assert.equal(seen.outbox.length, 0)
      await buyLabel('o1')
      await buyLabel('o1')
      assert.equal(seen.labels.size, 1)
      assert.equal(seen.outbox.length, 1)
    },
  },
]
