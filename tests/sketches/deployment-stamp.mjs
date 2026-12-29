/** A router and a pipeline that log each call; `fault` names the step that throws, or fails the gate. */
const stubs = () => {
  const log = [];
  const fault = { at: null };
  const step = (name, stamp) => {
    log.push(`${name} ${stamp.id}`);
    if (fault.at === name) throw new Error(`${name} failed`);
  };
  return {
    log,
    fault,
    errorRate: () => 0,
    provision: async ({ region, version }) => {
      const stamp = { id: `${region}-${version}` };
      step('provision', stamp);
      return stamp;
    },
    smokeTest: async (s) => step('smoke', s),
    destroy: async (s) => step('destroy', s),
    router: {
      unitIn: async (region) => ({ id: `${region}-old` }),
      register: async (s) => step('register', s),
      deregister: async (s) => step('deregister', s),
      shift: async (_from, to) => {
        step(to.id.endsWith('-old') ? 'back' : 'shift', to);
        return fault.at !== 'gate';
      },
    },
  };
};

const has = 'async function releaseTo(';
const get = ['releaseTo'];

export default [
  {
    has,
    proves: 'a good release replaces each old stamp in turn',
    get,
    stubs,
    async run({ releaseTo }, { assert, stubs: { log } }) {
      await releaseTo(['eu', 'us'], 'v2');
      const one = (r) => [`provision ${r}-v2`, `smoke ${r}-v2`, `register ${r}-v2`, `shift ${r}-v2`, `deregister ${r}-old`, `destroy ${r}-old`];
      assert.deepEqual(log, [...one('eu'), ...one('us')]);
    },
  },
  {
    has,
    proves: 'whichever step fails, the new stamp is destroyed, the old one stays and the release stops',
    get,
    stubs,
    async run({ releaseTo }, { assert, stubs: { log, fault } }) {
      for (const at of ['smoke', 'register', 'shift', 'gate']) {
        log.length = 0;
        fault.at = at;
        await assert.rejects(releaseTo(['eu', 'us'], 'v2'));
        assert.equal(log.at(-1), 'destroy eu-v2', at);
        assert.ok(log.includes('deregister eu-v2'), at);
        assert.ok(!log.includes('destroy eu-old'), at);
        assert.ok(!log.some((l) => l.includes('us-')), at);
      }
    },
  },
  {
    has,
    proves: 'a router that also fails does not keep the failed stamp alive',
    get,
    stubs,
    async run({ releaseTo }, { assert, stubs: { log, fault, router } }) {
      fault.at = 'smoke';
      router.deregister = async () => { throw new Error('router down'); };
      await assert.rejects(releaseTo(['eu'], 'v2'));
      assert.equal(log.at(-1), 'destroy eu-v2');
    },
  },
];
