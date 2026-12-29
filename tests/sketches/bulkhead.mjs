import { setTimeout as sleep } from 'node:timers/promises'

const failed = []
const ran = []
export default [
  {
    has: 'const pools = {',
    proves: 'a task that fails, and a failure that cannot be recorded, stay inside one compartment',
    get: ['pools'],
    stubs: () => ({
      claimTask: async type => ({ type }),
      runTask: async task => {
        if (task.type !== 'invite') throw new Error(`${task.type} timed out`)
        ran.push(task.type)
      },
      failTask: async (task, err) => {
        failed.push([task.type, err.message])
        if (task.type === 'sanctionsVendor') throw new Error('database down')
      },
      console: { error() {} },
    }),
    async run({ pools }, { assert }) {
      await sleep(20)
      assert.deepEqual(failed, [['idVendor', 'idVendor timed out'], ['sanctionsVendor', 'sanctionsVendor timed out']])
      assert.deepEqual(ran, ['invite'])
      assert.deepEqual(Object.values(pools).map(p => p.free()), [20, 8, 10])
      const hung = Array.from({ length: 8 }, () => pools.sanctionsVendor.run(() => sleep(20)))
      await assert.rejects(pools.sanctionsVendor.run(async () => {}), /pool full/)
      assert.equal(pools.idVendor.free(), 20)
      await Promise.all(hung)
      assert.equal(pools.sanctionsVendor.free(), 8)
    },
  },
]
