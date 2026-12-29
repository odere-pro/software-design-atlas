/**
 * A stand-in for the operating system and the proxy: no real sandbox runs and no real path or host is touched.
 * It enforces only what the page passes to `confine`, and reports a denial only through the page's own callbacks.
 * An extra path list in `filesystem` (any key but the two roots and the hosts) counts as closed to writes.
 */
async function confine(command, { filesystem, proxy }) {
  const under = (roots, p) => roots.some(r => p === r || p.startsWith(`${r}/`))
  const { readRoots, writeRoots, allowHosts: _, ...rest } = filesystem
  const closed = Object.values(rest).filter(Array.isArray).flat()
  const gate = (ok, target, tell) => { if (!ok) tell(target); return ok }
  await command({
    read: p => gate(under(readRoots, p), p, filesystem.onDenied),
    write: p => gate(under(writeRoots, p) && !under(closed, p), p, filesystem.onDenied),
    connect: h => gate(proxy.allow.includes(h), h, proxy.onRefusal),
  })
}

const ALERT = 3
function stubs(agentCommand) {
  const flagged = [], saved = []
  let clock = 0
  return {
    flagged, saved, agentCommand, confine, workspace: '/ws', toolchainCache: '/cache', sessionId: 's1',
    REFUSAL_ALERT: ALERT, now: () => ++clock,
    saveRefusals: async (id, list) => { saved.push([id, list.map(r => r.target)]) },
    flagForReview: async (id, list) => { flagged.push([id, list.length]) },
  }
}
const seen = {}
const sketch = { has: 'type Boundary = {', get: ['boundary', 'refusals'] }

export default [
  {
    ...sketch,
    proves: 'under the boundary it prints, home keys and an unlisted host are refused while the workspace and the listed hosts work',
    stubs: () => stubs(async os => {
      seen.key = os.read('/home/me/.ssh/id_ed25519')
      seen.evil = os.connect('evil.example')
      seen.look = os.connect('evil.api.github.com')
      seen.work = [os.read('/ws/a.ts'), os.write('/ws/a.ts'), os.read('/cache/x'), os.connect('api.github.com')]
      seen.cacheWrite = os.write('/cache/x')
    }),
    run(_, { assert }) {
      assert.deepEqual([seen.key, seen.evil, seen.look, seen.cacheWrite], [false, false, false, false])
      assert.deepEqual(seen.work, [true, true, true, true])
    },
  },
  {
    ...sketch,
    proves: 'a denied path and a refused host land in one list, each with its kind, target and time',
    stubs: () => stubs(async os => { os.read('/home/me/.ssh/id_ed25519'); os.connect('evil.example') }),
    run({ refusals }, { assert, stubs: { flagged } }) {
      assert.deepEqual(refusals, [
        { kind: 'path', target: '/home/me/.ssh/id_ed25519', at: 1 },
        { kind: 'host', target: 'evil.example', at: 2 },
      ])
      assert.deepEqual(flagged, [], 'a few refusals are normal')
    },
  },
  {
    ...sketch,
    proves: 'a finished run with more refusals than the alert level is flagged once, with its session and every refusal',
    stubs: () => stubs(async os => { for (let i = 0; i <= ALERT; i++) os.connect(`h${i}.example`) }),
    run(_, { assert, stubs: { flagged } }) {
      assert.deepEqual(flagged, [['s1', ALERT + 1]])
    },
  },
  {
    ...sketch,
    proves: 'one refused upload, below the alert level, is still saved with its session',
    stubs: () => stubs(async os => { os.connect('evil.example') }),
    run(_, { assert, stubs: { flagged, saved } }) {
      assert.deepEqual(saved, [['s1', ['evil.example']]])
      assert.deepEqual(flagged, [])
    },
  },
  {
    ...sketch,
    proves: 'the alert does not wait for the log of refusals, so a save that fails cannot stop it',
    stubs: () => {
      const all = stubs(async os => { for (let i = 0; i <= ALERT; i++) os.connect(`h${i}.example`) })
      return { ...all, saveRefusals: async () => {
        await new Promise(r => setTimeout(r, 10))
        seen.alertsDuringSave = all.flagged.length
      } }
    },
    run(_, { assert }) { assert.equal(seen.alertsDuringSave, 1) },
  },
  {
    ...sketch,
    proves: 'the boundary keeps git hooks in the workspace read-only, as the page tells the reader to',
    stubs: () => stubs(async os => { seen.hook = os.write('/ws/.git/hooks/pre-commit') }),
    run(_, { assert }) {
      assert.equal(seen.hook, false, 'the agent can write a git hook, which later runs outside the boundary')
    },
  },
]
