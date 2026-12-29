const ref = { source: 'docker.io/python', digest: 'sha256:1', type: 'oci' }
const NAMES = ['scanVulnerabilities', 'scanMalware', 'verifySignature', 'evaluateBillOfMaterials', 'checkLicence', 'scanPolicy']

/** What the next run of each check answers; a missing name passes. */
let answers = {}
/** The checks that ran, with the source each one read. */
let ran = []
const checks = () => Object.fromEntries(NAMES.map(name => [name, async r => {
  ran.push([name, r.source])
  if (answers[name] === 'throw') throw new Error('scanner down')
  return { name, passed: true, critical: false, detail: '', ...answers[name] }
}]))

async function go(quarantine, { type = 'oci', results = {}, auditFails = false, publishFails = false } = {}) {
  answers = results
  ran = []
  const log = []
  const store = name => ({
    async import(r) { log.push(`${name} import ${r.source}`); return { ...r, source: name } },
    async publish(r) { if (publishFails) throw new Error('store down'); log.push(`publish from ${r.source}`) },
    async destroy(r) { log.push(`destroy in ${r.source}`) },
  })
  const audit = { async record(r, _results, verdict) { if (auditFails) throw new Error('audit down'); log.push(`audit ${r.source} ${verdict}`) } }
  const error = await quarantine({ ...ref, type }, store('untrusted'), store('trusted'), audit).then(() => null, e => e)
  return { log, error }
}

const base = { has: 'async function quarantine', get: ['quarantine', 'CHECKS'], stubs: checks }

export default [
  {
    ...base,
    proves: 'the checks and publish read the quarantined copy, and the verdict is recorded before publishing',
    async run({ quarantine }, { assert }) {
      const { log } = await go(quarantine)
      assert.ok(ran.length === 4 && ran.every(([, source]) => source === 'untrusted'), JSON.stringify(ran))
      assert.deepEqual(log, ['untrusted import docker.io/python', 'audit docker.io/python passed', 'publish from untrusted', 'audit docker.io/python published', 'destroy in untrusted'])
    },
  },
  {
    ...base,
    proves: 'a critical failure or a check that throws rejects, and a lesser failure does not block',
    async run({ quarantine }, { assert }) {
      for (const bad of [{ passed: false, critical: true }, 'throw']) {
        const { log } = await go(quarantine, { results: { scanMalware: bad } })
        assert.deepEqual(log.slice(1), ['audit docker.io/python rejected', 'destroy in untrusted'])
      }
      const { log } = await go(quarantine, { results: { scanVulnerabilities: { passed: false, critical: false } } })
      assert.ok(log.includes('publish from untrusted'))
    },
  },
  {
    ...base,
    proves: 'when the audit trail is down nothing is published, and the copy is still destroyed',
    async run({ quarantine }, { assert }) {
      const { log, error } = await go(quarantine, { auditFails: true })
      assert.match(error.message, /audit down/)
      assert.deepEqual(log.slice(1), ['destroy in untrusted'])
    },
  },
  {
    ...base,
    proves: 'the audit trail says published only when the trusted store took the artifact',
    async run({ quarantine }, { assert }) {
      const failed = await go(quarantine, { publishFails: true })
      assert.match(failed.error.message, /store down/)
      assert.deepEqual(failed.log.slice(1), ['audit docker.io/python passed', 'destroy in untrusted'])
      const { log } = await go(quarantine)
      assert.ok(log.includes('audit docker.io/python published'), log.join(', '))
    },
  },
  {
    ...base,
    proves: 'a public package gets a malware scan',
    async run({ quarantine }, { assert }) {
      await go(quarantine, { type: 'package' })
      assert.ok(ran.some(([name]) => name === 'scanMalware'))
    },
  },
]
