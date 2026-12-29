/** A request with a JSON body; `declared` lies about its length when given. */
function request(body, { token = 'good', declared } = {}) {
  const headers = new Headers({ authorization: token })
  if (declared !== undefined) headers.set('content-length', String(declared))
  return { headers, text: body }
}
/** Stand-ins of the gate's collaborators; each records the step it was asked for. */
function world() {
  const log = []
  const sent = []
  const on = { limited: false, tokenThrows: false, limiterThrows: false }
  const step = name => { log.push(name) }
  const parse = v => (v && typeof v.sku === 'string' && Object.keys(v).length === 1 ? { sku: v.sku } : null)
  const limit = () => {
    step('limit')
    if (on.limiterThrows) throw new Error('store down')
    return !on.limited
  }
  return {
    log, sent, on,
    readCapped: async (req, cap) => { step('read'); return Buffer.byteLength(req.text) > cap ? null : req.text },
    verifyToken: async t => {
      step('token')
      if (on.tokenThrows) throw new Error('identity provider down')
      return t === 'good' ? { id: 'alice' } : null
    },
    limiter: { allow: async () => limit() },
    withinRateLimit: limit,
    parseOrder: body => { step('schema'); try { return parse(JSON.parse(body)) } catch { return null } },
    RequestSchema: { safeParse: v => { step('schema'); const data = parse(v); return data ? { success: true, data } : { success: false } } },
    ORDERS_URL: 'http://orders.internal/',
    fetch: async (url, init) => { sent.push({ url, ...init }); return new Response('done', { status: 201 }) },
    forwardToService: async (...a) => { sent.push(a); return new Response('done', { status: 201 }) },
  }
}
const good = '{"sku":"a1"}'
const big = JSON.stringify({ sku: 'x'.repeat(20_000) })
const nested = '['.repeat(2_000) + ']'.repeat(2_000)

/** What both sketches promise: each refusal has its status and nothing refused reaches the service. */
async function refuses(entry, { log, sent, on }, assert) {
  const cases = [
    ['too large', request(big), 413, ['read']],
    ['too large with a lying length', request(big, { declared: 5 }), 413, ['read']],
    ['bad token', request(good, { token: 'bad' }), 401, ['read', 'token']],
    ['over the limit', request(good), 429, ['read', 'token', 'limit'], { limited: true }],
    ['unknown field', request('{"sku":"a1","coupon":"X"}'), 400, ['read', 'token', 'limit', 'schema']],
    ['not JSON', request('{'), 400],
    ['deeply nested', request(nested), 400],
  ]
  for (const [why, req, status, steps, set] of cases) {
    Object.assign(on, { limited: false }, set)
    log.length = 0
    assert.equal((await entry(req)).status, status, why)
    if (steps) assert.deepEqual(log, steps, `${why}: the checks run in the order the page gives`)
    assert.equal(sent.length, 0, `${why}: reached the service`)
  }
  on.limited = false
  for (const fault of ['tokenThrows', 'limiterThrows']) {
    on[fault] = true
    const res = await entry(request(good)).catch(() => null)
    assert.ok(res === null || res.status >= 400, `${fault}: answered as a success`)
    assert.equal(sent.length, 0, `${fault}: reached the service`)
    on[fault] = false
  }
  assert.equal((await entry(request(good))).status, 201)
  assert.equal(sent.length, 1, 'a valid request is forwarded once')
}

const example = { has: 'async function gate(', get: ['gate'], stubs: world }
const sketch = { has: 'async function gatekeep(', get: ['handle'], stubs: world }

export default [
  {
    ...example,
    proves: 'the checks run in the stated order, and a request that fails one, or whose check errors, never reaches the service',
    run: ({ gate }, { assert, stubs }) => refuses(gate, stubs, assert),
  },
  {
    ...example,
    proves: 'the order is forwarded as JSON with the caller\'s id',
    async run({ gate }, { assert, stubs }) {
      await gate(request(good))
      const headers = new Headers(stubs.sent[0].headers)
      assert.equal(headers.get('x-caller-id'), 'alice', 'the service is not told who the caller is')
      assert.equal(headers.get('content-type'), 'application/json', 'a JSON parser would skip the body')
    },
  },
  {
    ...sketch,
    proves: 'the checks run in the stated order, and a request that fails one, or whose check errors, never reaches the service',
    run: ({ handle }, { assert, stubs }) => refuses(handle, stubs, assert),
  },
  {
    ...sketch,
    proves: 'an invalid token gets 401, and a credential check that cannot run gets 503',
    async run({ handle }, { assert, stubs }) {
      assert.equal((await handle(request(good, { token: 'bad' }))).status, 401)
      stubs.on.tokenThrows = true
      assert.equal((await handle(request(good))).status, 503, 'an outage reads as a bad credential')
      assert.equal(stubs.sent.length, 0)
    },
  },
  {
    ...sketch,
    proves: 'the service is told who the caller is, which it needs to re-check authorisation',
    async run({ handle }, { assert, stubs }) {
      await handle(request(good))
      assert.match(JSON.stringify(stubs.sent), /alice|good/, 'nothing forwarded names the caller')
    },
  },
  {
    ...sketch,
    proves: 'the rate limit holds when the count is in a store the copies share, which answers with a promise',
    stubs: () => ({ ...world(), withinRateLimit: async () => false }),
    async run({ handle }, { assert, stubs }) {
      assert.equal((await handle(request(good))).status, 429, 'a promise is truthy, so the limit never refuses')
      assert.equal(stubs.sent.length, 0)
    },
  },
]
