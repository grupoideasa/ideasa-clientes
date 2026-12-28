const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')

async function main() {
  const env = {
    BOLD_PUBLIC_KEY_TEST_002: 'test002',
    BOLD_INTEGRITY_SECRET_TEST_002: 'secret002',
    BOLD_PUBLIC_KEY_TEST_003: 'test003',
    BOLD_INTEGRITY_SECRET_TEST_003: 'secret003',
    BOLD_PUBLIC_KEY_002: 'DO_NOT_USE_PRODUCTION'
  }
  let lastAuthorization
  let voucher
  const context = vm.createContext({
    URL,
    AbortSignal,
    fetch: async (url, options) => {
      lastAuthorization = options.headers.Authorization
      return { ok: true, json: async () => voucher }
    }
  })
  const mod = new vm.SourceTextModule(fs.readFileSync('src/lib/server/bold.js', 'utf8'), { context })
  await mod.link(async name => {
    const values =
      name === 'crypto'
        ? { default: crypto }
        : {
            getEnv: key => {
              assert.ok(
                /^BOLD_(PUBLIC_KEY|INTEGRITY_SECRET)_TEST_00[23]$/.test(key),
                'Solo se deben leer llaves TEST de Boton de pagos'
              )
              return env[key] || ''
            },
            portalUrl: () => 'https://portal.example.test'
          }
    return new vm.SyntheticModule(
      Object.keys(values),
      function () {
        Object.entries(values).forEach(([k, v]) => this.setExport(k, v))
      },
      { context }
    )
  })
  await mod.evaluate()
  for (const company of ['002', '003']) {
    const order = {
      id: 'order-' + company,
      referencia: 'QA-' + company,
      moneda: 'COP',
      proveedor_preferido: 'bold_test',
      total_centavos: 123456
    }
    const config = mod.namespace.boldTestCheckout(order, company)
    assert.equal(config.apiKey, env['BOLD_PUBLIC_KEY_TEST_' + company])
    assert.equal(config.amount, '1234.56')
    assert.equal(
      config.integritySignature,
      crypto.createHash('sha256').update(`QA-${company}1234.56COPsecret${company}`).digest('hex')
    )
    assert.ok(!JSON.stringify(config).includes('secret'))
    voucher = { reference_id: order.referencia, total: 1234.56, payment_status: 'APPROVED', transaction_id: 'QA' }
    await mod.namespace.queryBoldTest(order, company)
    assert.equal(lastAuthorization, 'x-api-key ' + env['BOLD_PUBLIC_KEY_TEST_' + company])
    voucher.reference_id = 'OTHER'
    await assert.rejects(mod.namespace.queryBoldTest(order, company), /no coincide/)
    assert.throws(
      () => mod.namespace.boldTestCheckout({ ...order, proveedor_preferido: 'wompi' }, company),
      /no valida/
    )
  }
  delete env.BOLD_PUBLIC_KEY_TEST_002
  assert.throws(
    () => mod.namespace.boldTestKeys('002'),
    error => error.status === 503
  )
  assert.throws(() => mod.namespace.boldTestKeys('004'), /no habilitada/)
  console.log(
    'OK Bold: TEST 002/003, firmas y montos separados, sin llaves de datafonos/produccion, consulta autenticada y secretos privados.'
  )
}
main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
