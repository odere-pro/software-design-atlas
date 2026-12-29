/** A view that keeps what the presenter last told it. */
const screen = () => ({
  items: null,
  error: null,
  setItems(items) { this.items = items },
  setError(message) { this.error = message },
})

/** A todo store whose next calls fail while `down` names them. */
const store = () => ({
  down: new Set(),
  rows: [],
  async load() {
    if (this.down.has('load')) throw new Error('offline')
    return [...this.rows]
  },
  async add(text) {
    if (this.down.has('add')) throw new Error('offline')
    this.rows.push(text)
  },
})

const has = 'class TodoPresenter'
const get = ['TodoPresenter']
const stubs = () => ({})

export default [
  {
    has,
    proves: 'a load that succeeds after a failed one leaves no old error on the screen',
    get,
    stubs,
    async run({ TodoPresenter }, { assert }) {
      const [view, model] = [screen(), store()]
      const presenter = new TodoPresenter(view, model)
      model.down.add('load')
      await presenter.onLoad()
      assert.equal(view.error, "couldn't load todos")
      model.down.clear()
      await presenter.onLoad()
      assert.deepEqual([view.items, view.error], [[], null])
    },
  },
  {
    has,
    proves: 'a failed add and a failed reload report different errors, a retry clears them, and a blank text adds nothing',
    get,
    stubs,
    async run({ TodoPresenter }, { assert }) {
      const [view, model] = [screen(), store()]
      const presenter = new TodoPresenter(view, model)
      await presenter.onAddClicked('  ')
      assert.deepEqual([model.rows, view.items], [[], null])
      model.down.add('add')
      await presenter.onAddClicked('milk')
      assert.equal(view.error, "couldn't add todo")
      model.down = new Set(['load'])
      await presenter.onAddClicked('milk')
      assert.equal(view.error, "couldn't load todos")
      model.down.clear()
      await presenter.onAddClicked('eggs')
      assert.deepEqual([view.items, view.error], [['milk', 'eggs'], null])
    },
  },
  {
    has,
    proves: 'a result that arrives after detach never reaches the view',
    get,
    stubs,
    async run({ TodoPresenter }, { assert }) {
      const view = screen()
      const presenter = new TodoPresenter(view, store())
      const pending = presenter.onLoad()
      presenter.detach()
      await pending
      assert.equal(view.items, null)
    },
  },
]
