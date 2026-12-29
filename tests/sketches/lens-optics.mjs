export default [
  {
    has: 'interface Prism<S, A>',
    proves: 'a prism builds the whole value from its focus, and set leaves the other case unchanged',
    get: ['circleR'],
    run: ({ circleR }, { assert }) => {
      const circle = { kind: 'circle', r: 2 }
      const square = { kind: 'square', side: 2 }
      assert.deepEqual(circleR.build(5), { kind: 'circle', r: 5 })
      assert.equal(circleR.get(circleR.build(0)), 0)
      assert.deepEqual(circleR.build(circleR.get(circle)), circle)
      assert.deepEqual(circleR.set(7, circle), { kind: 'circle', r: 7 })
      assert.equal(circle.r, 2)
      assert.equal(circleR.get(square), undefined)
      assert.equal(circleR.set(7, square), square)
    },
  },
  {
    has: 'interface Prism<S, A>',
    proves: 'an update through a composed lens returns a new whole and leaves the original untouched',
    get: ['userCityL', 'user', 'shouted'],
    run: ({ userCityL, user, shouted }, { assert }) => {
      assert.equal(userCityL.get(shouted), 'LVIV')
      assert.equal(user.address.city, 'Lviv')
      const more = { name: 'Ann', address: { city: 'Lviv', zip: '79000' } }
      assert.deepEqual(userCityL.set('Kyiv', more), { name: 'Ann', address: { city: 'Kyiv', zip: '79000' } })
    },
  },
]
