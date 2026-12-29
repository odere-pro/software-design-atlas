export default [
  {
    has: 'class ScopedCredential',
    proves: 'a credential allows only its own action on its own resource, and nothing once it has expired',
    get: ['ScopedCredential'],
    async run({ ScopedCredential }, { assert }) {
      const token = ScopedCredential.issue(['write'], 'reports-bucket')
      assert.equal(token.can('write', 'reports-bucket'), true)
      assert.equal(token.can('delete', 'reports-bucket'), false, 'an action nobody granted')
      assert.equal(token.can('write', 'users-table'), false, 'a resource nobody granted')
      assert.equal(ScopedCredential.issue([], 'reports-bucket').can('write', 'reports-bucket'), false, 'an empty grant')
      const expired = ScopedCredential.issue(['write'], 'reports-bucket', -1)
      assert.equal(expired.can('write', 'reports-bucket'), false, 'an expired grant still works')
      const asked = ['write']
      const kept = ScopedCredential.issue(asked, 'reports-bucket')
      asked.push('delete')
      assert.equal(kept.can('delete', 'reports-bucket'), false, 'the caller widened a grant after issue')
    },
  },
]
