const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

async function main() {
  let rows = []
  const context = vm.createContext({})
  const hasura = new vm.SyntheticModule(['hasuraRequest'], function () {
    this.setExport('hasuraRequest', async () => ({ VENDEDORES: rows }))
  }, { context })
  const otp = new vm.SyntheticModule(['normalizeEmail'], function () {
    this.setExport('normalizeEmail', value => String(value || '').trim().toLowerCase())
  }, { context })
  const source = new vm.SourceTextModule(fs.readFileSync('src/lib/server/admin-data.js', 'utf8'), { context })
  await source.link(name => {
    if (name === './hasura') return hasura
    if (name === './otp') return otp
    throw new Error(`Unexpected import: ${name}`)
  })
  await source.evaluate()
  const lookup = source.namespace.findPortalStaffByEmail
  const base = {
    CODVENDEDOR: 1,
    EMAIL: 'admin@example.test',
    ACTIVO: 'F',
    DESCATALOGADO: 'F',
    PROVINCIA: 'admin'
  }

  rows = [base]
  assert.equal((await lookup(base.EMAIL)).rol, 'admin')
  assert.equal((await lookup(base.EMAIL)).codVendedor, 1)
  rows = [{ ...base, PROVINCIA: ' ADMIN ' }]
  assert.equal((await lookup(base.EMAIL)).rol, 'admin')
  for (const state of ['T', 'true', '1', true, 1]) {
    rows = [{ ...base, DESCATALOGADO: state }]
    assert.equal(await lookup(base.EMAIL), null)
  }
  rows = [{ ...base, PROVINCIA: 'vendedor' }]
  assert.equal(await lookup(base.EMAIL), null)
  rows = [{ ...base, PROVINCIA: 'vendedor', ACTIVO: 'T' }]
  assert.equal((await lookup(base.EMAIL)).rol, 'vendedor_pedidos')
  assert.equal(await lookup('another@example.test'), null)
  console.log('Admin access checks passed')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
