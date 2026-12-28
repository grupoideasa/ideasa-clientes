/* Pruebas aisladas. Sin conexiones a pasarelas ni escrituras en Hasura. */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

async function main() {
  const context = vm.createContext({ Buffer, URL, console })
  const session = {
    codCliente: 12,
    accounts: [
      { empresa: '002', codCliente: 12 },
      { empresa: '003', codCliente: 13 }
    ]
  }
  let company = '002'
  let orderProvider = 'wompi'
  const calls = []
  const historical = { id: 'historical', proveedor_preferido: 'mercadopago', estado: 'pago_confirmado' }
  function synthetic(values) {
    return new vm.SyntheticModule(
      Object.keys(values),
      function () {
        Object.entries(values).forEach(([key, value]) => this.setExport(key, value))
      },
      { context }
    )
  }
  const mockPayments = {
    listPaymentOrders: async () => ({ ordenes: [historical], pagos: [] }),
    createPaymentOrder: async input => {
      calls.push(['order', input])
      return { id: 'new-order' }
    },
    getPaymentOrderForClient: async () => {
      calls.push(['get'])
      return { id: 'order', proveedor_preferido: orderProvider, referencia: 'QA', total_centavos: 10000, moneda: 'COP' }
    },
    getPaymentOrderCompanyForWompi: async () => company,
    createWompiCheckoutUrl: input => {
      calls.push(['checkout', input])
      return { checkoutUrl: 'https://checkout.wompi.co/p/', providerPayload: {} }
    },
    insertPaymentAttempt: async input => {
      calls.push(['attempt', input])
      return { id: 'attempt' }
    }
  }
  async function route(filename) {
    const mod = new vm.SourceTextModule(fs.readFileSync(filename, 'utf8'), { context })
    await mod.link(async specifier => {
      if (specifier.endsWith('/bold')) return synthetic({ boldTestKeys: () => ({}), boldTestCheckout: () => ({}) })
      if (specifier.endsWith('/api'))
        return synthetic({
          allowMethods: () => true,
          requireClientSession: (req, res) => {
            if (req.session) return req.session
            res.status(401).json({})
            return null
          },
          sendApiError: (res, error) => {
            throw error
          }
        })
      if (specifier.endsWith('/client-data'))
        return synthetic({
          getOpenInvoices: async () => [],
          getOpenInvoicesForAccounts: async () => [
            { empresa: company, codCliente: 12, serie: 'QA', numero: '1', importeCentavos: 10000 }
          ]
        })
      if (specifier.endsWith('/payments')) return synthetic(mockPayments)
      throw new Error('Unexpected import: ' + specifier)
    })
    await mod.evaluate()
    return mod.namespace.default
  }
  async function invoke(handler, body, method = 'POST') {
    const res = {
      statusCode: 0,
      payload: null,
      status(code) {
        this.statusCode = code
        return this
      },
      json(value) {
        this.payload = value
        return this
      }
    }
    await handler({ method, session, body }, res)
    return res
  }
  const orders = await route('src/pages/api/client/payment-orders.js')
  const attempts = await route('src/pages/api/payments/create-attempt.js')
  for (const provider of ['mercadopago', 'manual', 'unknown', '']) {
    for (const handler of [orders, attempts]) {
      const before = calls.length
      assert.equal((await invoke(handler, { provider, invoices: [], orderId: 'old' })).statusCode, 400)
      assert.equal(calls.length, before, 'Un proveedor retirado no debe consultar ni escribir ordenes')
    }
  }
  for (company of ['002', '003']) {
    const created = await invoke(orders, {
      provider: 'wompi',
      invoices: [{ empresa: company, serie: 'QA', numero: '1' }]
    })
    assert.equal(created.statusCode, 201)
    assert.equal(calls.at(-1)[1].provider, 'wompi')
    assert.equal(calls.at(-1)[1].invoices[0].empresa, company)
    assert.equal((await invoke(attempts, { provider: 'wompi', orderId: 'order' })).statusCode, 201)
    assert.equal(calls.filter(call => call[0] === 'checkout').at(-1)[1].companyCode, company)
  }
  orderProvider = 'mercadopago'
  for (company of ['002', '003']) {
    const beforeBold = calls.length
    const response = await invoke(orders, { provider: 'bold', invoices: [{ empresa: company, serie: 'QA', numero: '1' }] })
    assert.equal(response.statusCode, 201)
    assert.equal(calls.length, beforeBold + 1)
    assert.equal(calls.at(-1)[1].provider, 'bold_test')
  }
  const before = calls.filter(call => call[0] === 'attempt').length
  assert.equal((await invoke(attempts, { provider: 'wompi', orderId: 'historical' })).statusCode, 409)
  assert.equal(calls.filter(call => call[0] === 'attempt').length, before)
  assert.equal((await invoke(orders, {}, 'GET')).payload.ordenes[0], historical)

  const env = {
    WOMPI_PUBLIC_KEY_002: 'pub_test_002',
    WOMPI_PUBLIC_KEY_003: 'pub_test_003',
    WOMPI_INTEGRITY_SECRET_002: 'integrity-002',
    WOMPI_INTEGRITY_SECRET_003: 'integrity-003'
  }
  const payments = new vm.SourceTextModule(fs.readFileSync('src/lib/server/payments.js', 'utf8'), { context })
  await payments.link(async specifier => {
    if (specifier === 'crypto') return synthetic({ default: crypto })
    if (specifier === './env')
      return synthetic({
        getEnv: key => env[key] || '',
        requireEnv: key => {
          throw new Error('Unexpected env: ' + key)
        },
        portalUrl: () => 'http://localhost:3000'
      })
    if (specifier === './hasura')
      return synthetic({
        hasuraRequest: () => {
          throw new Error('Unexpected DB call')
        }
      })
    return synthetic(
      Object.fromEntries(
        [
          'getDevOrderDetails',
          'getDevPaymentOrderForClient',
          'listDevPaymentOrders',
          'saveDevPaymentAttempt',
          'saveDevPaymentOrder'
        ].map(key => [key, () => null])
      )
    )
  })
  await payments.evaluate()
  for (const code of ['002', '003']) {
    const result = payments.namespace.createWompiCheckoutUrl({
      reference: 'QA',
      amountInCents: 10000,
      companyCode: code
    })
    const url = new URL(result.checkoutUrl)
    assert.equal(url.searchParams.get('public-key'), env[`WOMPI_PUBLIC_KEY_${code}`])
    assert.equal(
      url.searchParams.get('signature:integrity'),
      crypto
        .createHash('sha256')
        .update(`QA10000COP${env[`WOMPI_INTEGRITY_SECRET_${code}`]}`)
        .digest('hex')
    )
  }
  await assert.rejects(payments.namespace.createPaymentOrder({ provider: 'mercadopago', invoices: [] }), /Solo Wompi/)
  assert.equal('createMercadoPagoPreference' in payments.namespace, false)
  assert.equal(fs.existsSync(path.join('src/pages/api/webhooks', 'mercadopago.js')), false)
  assert.equal(/mercadopago/i.test(fs.readFileSync('src/pages/clientes/facturas.js', 'utf8')), false)
  console.log(
    'OK: Mercado Pago bloqueado, Wompi 002/003 con credenciales separadas, historial conservado y webhook retirado.'
  )
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
