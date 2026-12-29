const published = { orderId: 'o1', lines: [{ sku: 'A', qty: 2 }], address: { line1: '1 Main St', postcode: 'N1' } }

export default [
  {
    has: 'function toOrderConfirmed',
    proves: 'Sales publishes the shared fields only, and no price or discount reaches Shipping',
    get: ['toOrderConfirmed'],
    run({ toOrderConfirmed }, { assert }) {
      const order = { id: 'o1', lineItems: [{ sku: 'A', qty: 2, unitPriceCents: 500 }], discountCents: 100, address: published.address }
      assert.deepEqual(toOrderConfirmed(order), published)
      assert.deepEqual(toOrderConfirmed(order), published)
      assert.deepEqual(toOrderConfirmed({ ...order, lineItems: [] }).lines, [])
    },
  },
  {
    has: 'function onOrderConfirmed',
    proves: 'Shipping adds the weight from its own catalog, and an unknown SKU is an error',
    get: ['onOrderConfirmed'],
    run({ onOrderConfirmed }, { assert }) {
      const shipment = { id: 'o1', parcels: [{ sku: 'A', qty: 2, weightGrams: 40 }], destination: published.address }
      assert.deepEqual(onOrderConfirmed(published, new Map([['A', 40]])), shipment)
      assert.throws(() => onOrderConfirmed(published, new Map()), /unknown SKU A/)
    },
  },
]
