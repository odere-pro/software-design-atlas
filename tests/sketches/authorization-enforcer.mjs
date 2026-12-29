const has = 'class AuthorizationEnforcer'
const ROLES = { vera: ['viewer'], ed: ['editor'], ada: ['admin'], odd: ['auditor'] }

/** The page's own calls run as ada, an admin; the cases then ask for other users. */
const world = () => {
  const deleted = []
  return {
    deleted,
    getUserRoles: (id) => ROLES[id] ?? [],
    currentUser: { id: 'ada' },
    docId: 'd-42',
    doc: { ownerId: 'ed' },
    documents: { delete: async (id) => deleted.push(id) },
  }
}

export default [
  {
    has,
    proves: 'an editor writes only an owned document, and a write with no resource is refused',
    get: ['authz'],
    stubs: world,
    run({ authz }, { assert }) {
      assert.equal(authz.can('ed', 'write', { ownerId: 'ed' }), true)
      assert.equal(authz.can('ed', 'write', { ownerId: 'someone' }), false)
      assert.equal(authz.can('ed', 'write'), false)
      assert.throws(() => authz.enforce('ed', 'write'), /forbidden: write/)
      assert.equal(authz.can('ada', 'write', { ownerId: 'someone' }), true)
      assert.equal(authz.can('vera', 'write', { ownerId: 'vera' }), false)
    },
  },
  {
    has,
    proves: 'only an admin deletes, and a user with no role or an unknown role is refused',
    get: ['authz'],
    stubs: world,
    run({ authz }, { assert, stubs }) {
      assert.deepEqual(stubs.deleted, ['d-42'])
      assert.equal(authz.can('ed', 'delete'), false)
      assert.equal(authz.can('nobody', 'read'), false)
      assert.equal(authz.can('odd', 'read'), false)
      assert.throws(() => authz.enforce('vera', 'delete'), /forbidden: delete/)
    },
  },
]
