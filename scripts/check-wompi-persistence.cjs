/* Fallos y reintentos aislados. --live solo valida GraphQL con @skip, sin pagos reales. */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const documents = new Map()
const clone = value => structuredClone(value)

async function setup(company = '002') {
  const db = {
    orders: new Map(),
    details: new Map(),
    attempts: new Map(),
    payments: new Map(),
    applications: new Map(),
    events: new Map()
  }
  const faults = []
  let offline = false
  const invoices = [1, 2].map(numero => ({
    id: `QA-${company}-${numero}`,
    empresa: company,
    empresaNombre: company === '002' ? 'Pinturas Idea' : 'Pinturas Industriales',
    codCliente: -2,
    serie: 'QA',
    numero: String(numero),
    importeCentavos: 10000,
    importe: 100,
    fechaVencimiento: null
  }))
  const env = {
    PAYMENT_PERSISTENCE_OPTIONAL: 'true',
    WOMPI_PUBLIC_KEY_002: 'pub_test_002',
    WOMPI_PUBLIC_KEY_003: 'pub_test_003',
    WOMPI_INTEGRITY_SECRET_002: 'integrity-002',
    WOMPI_INTEGRITY_SECRET_003: 'integrity-003',
    WOMPI_EVENTS_SECRET_002: 'events-002',
    WOMPI_EVENTS_SECRET_003: 'events-003'
  }
  const context = vm.createContext({
    Buffer,
    URL,
    console,
    process: { env: { NODE_ENV: 'development', PAYMENT_PERSISTENCE_OPTIONAL: 'true' } }
  })
  const modules = new Map()
  const handlers = new Map()
  const synthetic = values =>
    new vm.SyntheticModule(
      Object.keys(values),
      function () {
        Object.entries(values).forEach(([key, value]) => this.setExport(key, value))
      },
      { context }
    )
  function fail(op, when) {
    const fault = faults.find(item => item.op === op && item.when === when && item.remaining > 0)
    if (fault) {
      fault.remaining--
      throw new Error('Simulated DB failure: ' + op)
    }
  }
  async function hasuraRequest(query, variables = {}) {
    const op = query.match(/(?:query|mutation)\s+(\w+)/)[1]
    documents.set(query, { query, variables: clone(variables) })
    if (offline) throw new Error('DB offline')
    fail(op, 'before')
    const empty = faults.find(item => item.op === op && item.when === 'empty' && item.remaining > 0)
    if (empty) {
      empty.remaining--
      return {}
    }
    let result
    if (op === 'CreatePaymentOrder') {
      const row = { ...clone(variables.object), id: crypto.randomUUID(), creado_en: new Date().toISOString() }
      db.orders.set(row.id, row)
      result = { insert_ordenes_pago_one: row }
    } else if (op === 'InsertPaymentOrderDetails') {
      for (const object of variables.objects) {
        const row = { ...clone(object), id: crypto.randomUUID() }
        db.details.set(row.id, row)
      }
      result = { insert_ordenes_pago_detalle: { affected_rows: variables.objects.length } }
    } else if (op === 'GetPaymentOrderForClient') result = { ordenes_pago_by_pk: db.orders.get(variables.id) || null }
    else if (op === 'GetOrderDetails')
      result = { ordenes_pago_detalle: [...db.details.values()].filter(row => row.orden_pago_id === variables.orderId) }
    else if (op === 'InsertPaymentAttempt') {
      const row = { ...clone(variables.object), id: crypto.randomUUID() }
      db.attempts.set(row.id, row)
      result = { insert_intentos_pago_one: row }
    } else if (op === 'FindGatewayEvent')
      result = {
        eventos_pasarela: [...db.events.values()].filter(
          row => row.proveedor === variables.provider && row.evento_id === variables.eventId
        )
      }
    else if (op === 'RecordGatewayEvent') {
      if (db.events.has(variables.object.id)) throw new Error('Duplicate event')
      db.events.set(variables.object.id, clone(variables.object))
      result = { insert_eventos_pasarela_one: variables.object }
    } else if (op === 'FindPaymentOrderByReference')
      result = { ordenes_pago: [...db.orders.values()].filter(row => row.referencia === variables.reference) }
    else if (op === 'FindExistingPayment')
      result = {
        pagos: [...db.payments.values()].filter(
          row => row.proveedor === variables.provider && row.transaccion_pasarela_id === variables.gatewayTransactionId
        )
      }
    else if (op === 'InsertApprovedPayment') {
      if (
        db.payments.has(variables.object.id) ||
        [...db.payments.values()].some(row => row.comprobante_numero === variables.object.comprobante_numero)
      )
        throw new Error('Duplicate payment')
      db.payments.set(variables.object.id, clone(variables.object))
      result = { insert_pagos_one: variables.object }
    } else if (op === 'GetPaymentApplications')
      result = { pagos_aplicados: [...db.applications.values()].filter(row => row.pago_id === variables.paymentId) }
    else if (op === 'InsertPaymentApplications') {
      if (variables.objects.some(object => db.applications.has(object.id))) throw new Error('Duplicate application')
      for (const object of variables.objects) db.applications.set(object.id, clone(object))
      result = { insert_pagos_aplicados: { affected_rows: variables.objects.length } }
    } else if (op === 'MarkPaymentAttemptsApproved') {
      let count = 0
      for (const row of db.attempts.values())
        if (row.proveedor === variables.provider && row.referencia === variables.reference) {
          Object.assign(row, { estado: 'aprobado', transaccion_pasarela_id: variables.gatewayTransactionId })
          count++
        }
      result = { update_intentos_pago: { affected_rows: count } }
    } else if (op === 'MarkOrderPaid') {
      const order = db.orders.get(variables.id)
      if (order) order.estado = 'pago_confirmado'
      result = { update_ordenes_pago_by_pk: order || null }
    } else if (op === 'ListPaymentOrders')
      result = { ordenes_pago: [...db.orders.values()], pagos: [...db.payments.values()] }
    else throw new Error('Unexpected operation: ' + op)
    fail(op, 'after')
    return clone(result)
  }
  async function load(filename) {
    if (modules.has(filename)) return modules.get(filename)
    const mod = new vm.SourceTextModule(fs.readFileSync(filename, 'utf8'), { context, identifier: filename })
    modules.set(filename, mod)
    await mod.link(async (specifier, parent) => {
      if (specifier === 'crypto') return synthetic({ default: crypto })
      if (specifier === './hasura') return synthetic({ hasuraRequest })
      if (specifier === './env')
        return synthetic({
          getEnv: (key, fallback = '') => env[key] || fallback,
          portalUrl: () => 'http://localhost:3000'
        })
      if (specifier.endsWith('/client-data'))
        return synthetic({ getOpenInvoicesForAccounts: async () => invoices, getOpenInvoices: async () => invoices })
      if (specifier.endsWith('/api'))
        return synthetic({
          allowMethods: () => true,
          requireClientSession: () => ({
            codCliente: -2,
            documento: 'QA',
            accounts: [{ empresa: company, codCliente: -2 }]
          }),
          sendApiError: (res, error, status = 500) => res.status(status).json({ error: error.message })
        })
      return load(path.resolve(path.dirname(parent.identifier), specifier + '.js'))
    })
    return mod
  }
  const api = await load(path.resolve('src/lib/server/payments.js'))
  await api.evaluate()
  async function invoke(filename, body, headers = {}) {
    if (!handlers.has(filename))
      handlers.set(
        filename,
        (async () => {
          const mod = await load(path.resolve(filename))
          await mod.evaluate()
          return mod.namespace.default
        })()
      )
    const handler = await handlers.get(filename)
    const result = { status: 0, body: null }
    const res = {
      status(code) {
        result.status = code
        return this
      },
      json(value) {
        result.body = value
        return this
      }
    }
    await handler({ method: 'POST', body, headers, query: {} }, res)
    return result
  }
  const orderRoute = 'src/pages/api/client/payment-orders.js'
  const attemptRoute = 'src/pages/api/payments/create-attempt.js'
  const webhookRoute = 'src/pages/api/webhooks/wompi.js'
  async function create(extra = {}) {
    const response = await invoke(orderRoute, { provider: 'wompi', invoices, ...extra })
    assert.equal(response.status, 201)
    return response.body.order
  }
  async function checkout(order) {
    return invoke(attemptRoute, { provider: 'wompi', orderId: order.id })
  }
  function event(order, id = 'QA-TX', timestamp = 123456, status = 'APPROVED') {
    const transaction = {
      id,
      status,
      reference: order.referencia,
      amount_in_cents: order.total_centavos,
      currency: 'COP'
    }
    const properties = [
      'transaction.id',
      'transaction.status',
      'transaction.amount_in_cents',
      'transaction.reference',
      'transaction.currency'
    ]
    const checksum = crypto
      .createHash('sha256')
      .update(
        `${transaction.id}${transaction.status}${transaction.amount_in_cents}${transaction.reference}${
          transaction.currency
        }${timestamp}${env[`WOMPI_EVENTS_SECRET_${company}`]}`
      )
      .digest('hex')
    return { event: 'transaction.updated', data: { transaction }, timestamp, signature: { properties, checksum } }
  }
  return {
    db,
    api: api.namespace,
    invoices,
    create,
    checkout,
    event,
    invoke,
    orderRoute,
    webhookRoute,
    offline(value) {
      offline = value
    },
    fault(op, when = 'before') {
      faults.push({ op, when, remaining: 1 })
    }
  }
}

function noCheckout(response, status = 503) {
  assert.equal(response.status, status, JSON.stringify(response.body))
  assert.equal('checkoutUrl' in response.body, false)
}

async function browserFailures() {
  require('@next/env').loadEnvConfig(process.cwd())
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
  const baseURL = process.env.WOMPI_TEST_URL || 'http://localhost:3000'
  const { hostname } = new URL(baseURL)
  if (!['localhost', '127.0.0.1'].includes(hostname)) throw new Error('La prueba solo se ejecuta en local.')
  const output = path.join(require('node:os').tmpdir(), 'ideasa-wompi-persistence')
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  try {
    for (const company of ['002', '003'])
      for (const failure of ['CreatePaymentOrder', 'InsertPaymentOrderDetails', 'InsertPaymentAttempt']) {
        const h = await setup(company)
        h.fault(failure)
        const client = {
          documento: 'QA-PERSISTENCIA',
          nombre: 'Cliente QA',
          codCliente: -2,
          roles: ['cliente'],
          accounts: [{ empresa: company, codCliente: -2 }],
          exp: Math.floor(Date.now() / 1000) + 600
        }
        const payload = Buffer.from(JSON.stringify(client)).toString('base64url')
        const signature = crypto
          .createHmac('sha256', process.env.CLIENT_SESSION_SECRET)
          .update(payload)
          .digest('base64url')
        const context = await browser.newContext({
          baseURL,
          viewport: company === '002' ? { width: 1366, height: 1000 } : { width: 390, height: 844 }
        })
        await context.addCookies([
          {
            name: 'ideasa_cliente_session',
            value: `${payload}.${signature}`,
            domain: hostname,
            path: '/',
            httpOnly: true,
            sameSite: 'Lax'
          }
        ])
        let externalRequests = 0
        await context.route('https://checkout.wompi.co/**', route => {
          externalRequests++
          return route.abort()
        })
        await context.route('**/api/**', async route => {
          const request = route.request()
          const url = new URL(request.url())
          let response
          if (url.pathname === '/api/client/me') response = { status: 200, body: { client, finance: {} } }
          else if (url.pathname === '/api/client/invoices') response = { status: 200, body: { invoices: h.invoices } }
          else if (url.pathname === '/api/client/payment-orders')
            response = await h.invoke(h.orderRoute, request.postDataJSON())
          else if (url.pathname === '/api/payments/create-attempt')
            response = await h.checkout({ id: request.postDataJSON().orderId })
          else throw new Error('Unexpected route: ' + url.pathname)
          return route.fulfill({
            status: response.status,
            contentType: 'application/json',
            body: JSON.stringify(response.body)
          })
        })
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        await page.goto('/clientes/facturas')
        await page.getByRole('checkbox', { name: 'Seleccionar factura 1', exact: true }).check()
        await page.getByRole('button', { name: 'Pagar selección', exact: true }).click()
        await page
          .getByText(
            'No pudimos guardar o verificar el registro del pago. Intenta de nuevo mas tarde; no realices otro pago si ya pagaste.',
            { exact: true }
          )
          .waitFor()
        assert.equal(new URL(page.url()).pathname, '/clientes/facturas')
        assert.equal(externalRequests, 0)
        assert.equal(errors.length, 0, errors.join('\n'))
        assert.equal(await page.getByRole('button', { name: 'Pagar selección', exact: true }).isEnabled(), true)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.screenshot({ path: path.join(output, `${company}-${failure}.png`), fullPage: true })
        await context.close()
      }
    console.log(
      'OK navegador: no se abre Wompi ante fallos de orden, facturas o intento; mensaje visible en ambas empresas.'
    )
    console.log('Capturas: ' + output)
  } finally {
    await browser.close()
  }
}

async function main() {
  for (const company of ['002', '003']) {
    for (const op of ['CreatePaymentOrder', 'InsertPaymentOrderDetails', 'InsertPaymentAttempt']) {
      const h = await setup(company)
      if (op === 'InsertPaymentAttempt') {
        const order = await h.create()
        h.fault(op, 'empty')
        noCheckout(await h.checkout(order))
      } else {
        h.fault(op, 'empty')
        noCheckout(await h.invoke(h.orderRoute, { provider: 'wompi', invoices: h.invoices }))
      }
    }
    for (const op of ['CreatePaymentOrder', 'InsertPaymentOrderDetails']) {
      const h = await setup(company)
      h.fault(op)
      noCheckout(await h.invoke(h.orderRoute, { provider: 'wompi', invoices: h.invoices }))
      assert.equal(h.db.attempts.size, 0)
      if (h.db.orders.size) noCheckout(await h.checkout([...h.db.orders.values()][0]), 500)
    }
    for (const op of ['GetPaymentOrderForClient', 'GetOrderDetails', 'InsertPaymentAttempt']) {
      const h = await setup(company)
      const order = await h.create()
      h.fault(op)
      noCheckout(await h.checkout(order))
    }
    const h = await setup(company)
    const order = await h.create({ origen_portal: 'VENDEDORES' })
    assert.equal(order.origen_portal, 'CLIENTES', 'El servidor debe ignorar el origen enviado por el navegador')
    assert.equal(h.db.orders.get(order.id).origen_portal, 'CLIENTES')
    assert.equal((await h.checkout(order)).status, 201)
    assert.equal(h.db.attempts.size, 1)
    for (const id of ['dev-order-old', 'stateless-order:old.token']) noCheckout(await h.checkout({ id }), 404)
    h.offline(true)
    await assert.rejects(h.api.listPaymentOrders([-2]), error => error.status === 503)
    h.offline(false)
    const signed = h.event(order)
    const first = await h.invoke(h.webhookRoute, signed)
    assert.equal(first.status, 200)
    assert.equal((await h.invoke(h.webhookRoute, signed)).status, 200)
    assert.equal(h.db.events.size, 1)
    assert.equal(h.db.payments.size, 1)
    assert.equal(h.db.applications.size, 2)
    assert.equal(h.db.orders.get(order.id).estado, 'pago_confirmado')
    console.log(
      `OK ${company}: guardado obligatorio antes de Wompi, sin fallback aun con la antigua opcion true, confirmacion idempotente.`
    )
  }
  for (const op of [
    'FindGatewayEvent',
    'RecordGatewayEvent',
    'FindPaymentOrderByReference',
    'FindExistingPayment',
    'GetOrderDetails',
    'InsertApprovedPayment',
    'GetPaymentApplications',
    'InsertPaymentApplications',
    'MarkPaymentAttemptsApproved',
    'MarkOrderPaid'
  ]) {
    const h = await setup()
    const order = await h.create()
    assert.equal((await h.checkout(order)).status, 201)
    h.fault(op)
    const event = h.event(order)
    assert.equal((await h.invoke(h.webhookRoute, event)).status, 503, op)
    assert.equal((await h.invoke(h.webhookRoute, event)).status, 200, 'Retry: ' + op)
    assert.equal(h.db.events.size, 1, op)
    assert.equal(h.db.payments.size, 1, op)
    assert.equal(h.db.applications.size, 2, op)
    assert.equal(h.db.orders.get(order.id).estado, 'pago_confirmado')
  }
  for (const op of ['RecordGatewayEvent', 'InsertApprovedPayment', 'InsertPaymentApplications']) {
    const h = await setup()
    const order = await h.create()
    await h.checkout(order)
    h.fault(op, 'after')
    assert.equal((await h.invoke(h.webhookRoute, h.event(order))).status, 200, 'Lost acknowledgement: ' + op)
    assert.equal(h.db.payments.size, 1)
    assert.equal(h.db.applications.size, 2)
  }
  {
    const h = await setup('003')
    const order = await h.create()
    await h.checkout(order)
    const event = h.event(order)
    // Simular dos entregas concurrentes, no dos transferencias bancarias.
    const results = await Promise.all([h.invoke(h.webhookRoute, event), h.invoke(h.webhookRoute, event)])
    assert.ok(
      results.every(result => result.status === 200),
      JSON.stringify(results)
    )
    assert.equal(h.db.events.size, 1)
    assert.equal(h.db.payments.size, 1)
    assert.equal(h.db.applications.size, 2)
    const second = h.event(order, 'QA-SECOND-TX', 123457)
    assert.equal((await h.invoke(h.webhookRoute, second)).status, 200)
    assert.equal(h.db.payments.size, 2)
    assert.equal(new Set([...h.db.payments.values()].map(row => row.comprobante_numero)).size, 2)
  }
  {
    const h = await setup()
    const order = await h.create()
    await h.checkout(order)
    h.db.orders.delete(order.id)
    assert.equal((await h.invoke(h.webhookRoute, h.event(order))).status, 500)
    assert.equal(h.db.payments.size, 0)
    assert.equal(h.db.events.size, 1, 'La notificacion debe conservarse para revision')
  }
  {
    const h = await setup()
    const order = await h.create()
    await h.checkout(order)
    assert.equal((await h.invoke(h.webhookRoute, h.event(order, 'QA-TX', 123456, 'PENDING'))).status, 200)
    assert.equal((await h.invoke(h.webhookRoute, h.event(order))).status, 200)
    assert.equal(h.db.events.size, 2, 'Cambios de estado en el mismo segundo no deben colisionar')
    assert.equal(h.db.payments.size, 1)
  }
  {
    const h = await setup()
    const order = await h.create()
    await h.checkout(order)
    const invalid = h.event(order)
    invalid.signature.checksum = '0'.repeat(64)
    assert.equal((await h.invoke(h.webhookRoute, invalid)).status, 401)
    assert.equal((await h.invoke(h.webhookRoute, h.event(order))).status, 200)
    assert.equal(h.db.events.size, 2, 'Un intento invalido no debe bloquear la notificacion autentica')
  }
  for (const origin of [null, 'VENDEDORES']) {
    const h = await setup()
    const order = await h.create()
    h.db.orders.get(order.id).origen_portal = origin
    assert.equal((await h.checkout(order)).status, 201)
    assert.equal((await h.invoke(h.webhookRoute, h.event(order))).status, 200)
    assert.equal(h.db.orders.get(order.id).origen_portal, origin, 'No se debe cambiar el origen de una orden existente')
  }
  console.log(
    'OK origen: nuevas ordenes CLIENTES en ambas empresas, sin suplantacion desde el navegador ni cambios al historial.'
  )
  if (process.argv.includes('--browser')) await browserFailures()
  if (process.argv.includes('--live')) {
    require('@next/env').loadEnvConfig(process.cwd())
    const fields = [
      'insert_ordenes_pago_one',
      'insert_ordenes_pago_detalle',
      'ordenes_pago_by_pk',
      'ordenes_pago',
      'pagos',
      'ordenes_pago_detalle',
      'insert_intentos_pago_one',
      'eventos_pasarela',
      'insert_eventos_pasarela_one',
      'insert_pagos_one',
      'pagos_aplicados',
      'insert_pagos_aplicados',
      'update_intentos_pago',
      'update_ordenes_pago_by_pk'
    ]
    for (const { query, variables } of documents.values()) {
      let skipped = query
      for (const field of fields)
        skipped = skipped.replace(new RegExp('(\\b' + field + '\\s*\\([^]*?\\))\\s*\\{', 'g'), '$1 @skip(if: true) {')
      assert.ok(skipped.includes('@skip(if: true)'))
      const response = await fetch(process.env.HASURA_GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.HASURA_ADMIN_SECRET },
        body: JSON.stringify({ query: skipped, variables }),
        signal: AbortSignal.timeout(30000)
      })
      const result = await response.json()
      assert.ok(!result.errors, JSON.stringify(result.errors))
    }
    console.log('OK: operaciones GraphQL validadas con @skip en Hasura, sin escrituras reales.')
  }
  console.log(
    'OK: caidas en cada etapa del webhook, recuperacion parcial, respuestas perdidas y concurrencia sin duplicados.'
  )
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
