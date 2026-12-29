const node = (id, healthy, rttMs) => ({ id, region: id, healthy, rttMs });

/** A replica that holds the writes in `seen`; the wait gives up after its limit. */
const stubs = () => {
  const seen = new Set();
  const poll = async (token, until) => {
    while (!seen.has(token)) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 2));
    }
    return true;
  };
  return {
    seen,
    waitForReplication: (_node, token, ms = 50) => poll(token, Date.now() + ms),
    readLocalReplica: async (_node, key) => `value of ${key}`,
  };
};

export default [
  {
    has: 'function routeTo(',
    proves: 'the nearest healthy node wins, and no healthy node gives null',
    get: ['routeTo'],
    stubs,
    run({ routeTo }, { assert }) {
      const nodes = [node('a', false, 10), node('b', true, 90), node('c', true, 40)];
      assert.equal(routeTo(nodes).id, 'c');
      assert.equal(routeTo([node('a', false, 10)]), null);
      assert.equal(routeTo([]), null);
    },
  },
  {
    has: 'async function read(',
    proves: 'a session read waits for its write, and fails in time when the write was lost',
    get: ['read'],
    stubs,
    async run({ read }, { assert, stubs: { seen } }) {
      const b = node('b', true, 40);
      assert.equal(await read(b, 'k', 'local', 'w1'), 'value of k');
      await assert.rejects(read(b, 'k', 'session', 'w1', 20), /has not received/);
      setTimeout(() => seen.add('w1'), 10);
      assert.equal(await read(b, 'k', 'session', 'w1', 500), 'value of k');
      assert.equal(await read(b, 'k', 'session', 'w1', 20), 'value of k');
    },
  },
];
