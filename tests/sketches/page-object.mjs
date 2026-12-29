/** A browser that logs in one user: it records each action and shows the banner or the error by the outcome. */
function browser() {
  const log = []
  const typed = {}
  const shown = new Set()
  const field = (selector) => /email/.test(selector) ? 'email' : 'password'
  return {
    log,
    shown,
    goto: async (path) => void log.push(`goto ${path}`),
    locator: (selector) => ({
      selector,
      fill: async (text) => { typed[field(selector)] = text; log.push(`fill ${selector}`) },
      click: async () => {
        log.push(`click ${selector}`)
        shown.clear()
        shown.add(typed.password === 'secret' ? '[data-testid=welcome-banner]' : '[data-testid=login-error]')
      },
    }),
  }
}

const expectOn = (page) => (locator) => ({
  toBeVisible: async () => {
    if (!page.shown.has(locator.selector)) throw new Error(`${locator.selector} is not visible`)
  },
})

const stubs = () => {
  const page = browser()
  return { page, expect: expectOn(page) }
}

export default [
  {
    has: 'class DashboardPage',
    proves: 'login() returns the dashboard page object, loginExpectingError() the same login page object, and the test checks the outcome',
    get: ['LoginPage', 'DashboardPage'],
    stubs,
    async run({ LoginPage, DashboardPage }, { assert, stubs: { page, expect } }) {
      assert.equal(page.log.length, 4) // the sketch's own test has run: one goto, two fills, one click

      const login = new LoginPage(page)
      assert.equal(await login.loginExpectingError('a@b.com', 'wrong'), login)
      await expect(login.error()).toBeVisible()

      // login() does not check the outcome: the test's own assertion fails
      const dashboard = await login.login('a@b.com', 'wrong')
      assert.ok(dashboard instanceof DashboardPage)
      await assert.rejects(expect(dashboard.welcomeBanner()).toBeVisible())

      // the same object works again after a rejection
      await expect((await login.login('a@b.com', 'secret')).welcomeBanner()).toBeVisible()
    },
  },
  {
    has: "'#user-email'",
    proves: 'one call fills both fields and submits, through selectors held in the page object',
    get: ['LoginPage'],
    stubs: () => ({
      page: browser(),
      DashboardPage: class { greeting = async () => 'Welcome back' },
      expect: (text) => ({ toContain: (part) => { if (!text.includes(part)) throw new Error(text) } }),
    }),
    async run(_, { assert, stubs: { page } }) {
      assert.deepEqual(page.log, ['fill #user-email', 'fill #password', 'click #submit'])
    },
  },
]
