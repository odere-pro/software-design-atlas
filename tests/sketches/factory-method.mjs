export default [
  {
    has: 'abstract class Logistics',
    proves: 'the base planning code runs unchanged against the vehicle and the route each creator supplies, also for a creator added later',
    get: ['Logistics', 'RoadLogistics', 'SeaLogistics'],
    run({ Logistics, RoadLogistics, SeaLogistics }, { assert }) {
      const sea = new SeaLogistics()
      assert.equal(sea.planDelivery('box'), 'box delivered by sea, port to port')
      assert.equal(sea.planDelivery('crate'), 'crate delivered by sea, port to port')
      assert.equal(new RoadLogistics().planDelivery('box'), 'box delivered by road, door to door')
      class AirLogistics extends Logistics {
        createTransport() { return { deliver: cargo => `${cargo} delivered by air` } }
        route() { return 'airport to airport' }
      }
      assert.equal(new AirLogistics().planDelivery('box'), 'box delivered by air, airport to airport')
      assert.equal(AirLogistics.prototype.planDelivery, SeaLogistics.prototype.planDelivery)
    },
  },
]
