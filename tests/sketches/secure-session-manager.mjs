const MINUTE = 60_000
const res = () => ({ cookies: {}, cookie(name, value) { this.cookies[name] = value } })
const req = sid => ({ cookies: { sid } })

/** Runs `body` with a clock it can move. */
function withClock(body) {
  const real = Date.now
  let now = real()
  Date.now = () => now
  try { body(ms => { now += ms }) } finally { Date.now = real }
}

export default [
  {
    has: 'const sessions = new Map',
    proves: 'login replaces a planted id, logout ends the session, and an unknown or missing id is nobody',
    get: ['sessions', 'login', 'currentUser', 'logout'],
    run({ sessions, login, currentUser, logout }, { assert }) {
      sessions.clear()
      assert.equal(currentUser(req(undefined)), null)
      const r = res()
      login(req('abc123'), r, 'u1')
      assert.notEqual(r.cookies.sid, 'abc123')
      assert.equal(currentUser(req('abc123')), null)
      assert.equal(currentUser(req(r.cookies.sid)), 'u1')
      logout(req(r.cookies.sid))
      logout(req(r.cookies.sid))
      assert.equal(currentUser(req(r.cookies.sid)), null)
    },
  },
  {
    has: 'const sessions = new Map',
    proves: 'an expired session is refused and its entry is deleted, after idling or at the absolute cap',
    get: ['sessions', 'login', 'currentUser'],
    run({ sessions, login, currentUser }, { assert }) {
      withClock(advance => {
        sessions.clear()
        const idle = res()
        login(req(), idle, 'u1')
        advance(31 * MINUTE)
        assert.equal(currentUser(req(idle.cookies.sid)), null)
        assert.equal(sessions.size, 0, 'the idle entry stays in the store')

        const active = res()
        login(req(), active, 'u2')
        for (let i = 0; i < 24; i++) { advance(20 * MINUTE); assert.equal(currentUser(req(active.cookies.sid)), 'u2') }
        advance(1)
        assert.equal(currentUser(req(active.cookies.sid)), null)
        assert.equal(sessions.size, 0, 'the capped entry stays in the store')
      })
    },
  },
  {
    has: 'class SessionStore',
    proves: 'two uploads can pass validate, but only one spends the link, and a resend or expiry ends the old one',
    get: ['SessionStore'],
    run({ SessionStore }, { assert }) {
      withClock(advance => {
        const store = new SessionStore()
        assert.equal(store.validate('unknown'), null)
        const token = store.create('f1', 'p1')
        assert.ok(store.validate(token) && store.validate(token))
        assert.deepEqual([store.consume(token), store.consume(token)], [true, false])
        const old = store.create('f2', 'p2')
        const fresh = store.rotate('f2', 'p2')
        assert.equal(store.validate(old), null)
        assert.ok(store.validate(fresh))
        advance(48 * 60 * MINUTE + 1)
        assert.equal(store.consume(fresh), false)
      })
    },
  },
]
