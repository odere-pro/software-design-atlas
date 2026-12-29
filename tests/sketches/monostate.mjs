export default [
  {
    has: 'class FeatureFlags',
    proves: 'a flag enabled through one instance is on for every other, and reset clears it for the next test',
    get: ['FeatureFlags'],
    run({ FeatureFlags }, { assert }) {
      FeatureFlags.reset()
      const [ui, api] = [new FeatureFlags(), new FeatureFlags()]
      assert.equal(api.isOn('darkMode'), false)
      ui.enable('darkMode')
      ui.enable('darkMode')
      assert.equal(api.isOn('darkMode'), true)
      assert.notEqual(ui, api)
      FeatureFlags.reset()
      FeatureFlags.reset()
      assert.equal(ui.isOn('darkMode'), false)
      assert.equal(new FeatureFlags().isOn('darkMode'), false)
    },
  },
]
