/* UI local con cuentas y APIs simuladas. No escribe pagos en Hasura. */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
require('@next/env').loadEnvConfig(process.cwd())
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
const baseURL = process.env.MANUAL_TEST_URL || 'http://localhost:3000'
const { hostname } = new URL(baseURL)
if (!['localhost', '127.0.0.1'].includes(hostname)) throw new Error('La prueba UI solo puede ejecutarse en local.')
const output = path.join(os.tmpdir(), 'ideasa-manual-payments-ui')
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5FAAAAAASUVORK5CYII=',
  'base64'
)
const invoices = ['002', '003'].map((empresa, index) => ({
  empresa,
  empresaNombre: index ? 'Pinturas Industriales' : 'Pinturas Idea',
  codCliente: 12 + index,
  id: empresa + '-F-' + (index + 1),
  serie: 'F',
  numero: String(index + 1),
  importeCentavos: 125000,
  importe: 1250,
  fechaDocumento: '2026-11-01',
  fechaVencimiento: '2026-11-30'
}))
const client = {
  documento: 'DEMO-UI',
  nombre: 'Cliente de prueba',
  codCliente: 12,
  roles: ['cliente'],
  accounts: invoices.map(i => ({ empresa: i.empresa, empresaNombre: i.empresaNombre, codCliente: i.codCliente }))
}
const admin = {
  nombre: 'Administrador de prueba',
  email: 'admin@example.test',
  codVendedor: 1,
  roles: ['admin_clientes']
}
const rows = new Map()

function cookie(session) {
  const payload = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(Date.now() / 1000) + 3600 })).toString(
    'base64url'
  )
  const signature = crypto.createHmac('sha256', process.env.CLIENT_SESSION_SECRET).update(payload).digest('base64url')
  return {
    name: 'ideasa_cliente_session',
    value: `${payload}.${signature}`,
    domain: hostname,
    path: '/',
    httpOnly: true,
    sameSite: 'Lax'
  }
}

async function routes(page) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null
    let result
    if (url.pathname === '/api/client/me') result = { client, finance: {} }
    else if (url.pathname === '/api/client/invoices') result = { invoices }
    else if (url.pathname === '/api/client/payment-orders') result = { ordenes: [], pagos: [] }
    else if (url.pathname === '/api/client/manual-payments') {
      if (body) {
        const invoice = invoices.find(i => i.empresa === body.invoices[0].empresa)
        assert.ok(body.invoices.every(i => i.empresa === invoice.empresa))
        const id =
          invoice.empresa === '002' ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222'
        const payment = {
          id,
          empresa: invoice.empresa,
          referencia: `BREB-${invoice.empresa}-${id}`,
          documento: client.documento,
          total_centavos: invoice.importeCentavos,
          estado: 'pendiente_comprobante',
          version: 1,
          creado_en: new Date().toISOString(),
          summary: {
            companyName: invoice.empresaNombre,
            clientName: client.nombre,
            destination: {
              key: invoice.empresa === '002' ? '0030458194' : '0030458723',
              qr: process.env[`BREB_QR_PATH_${invoice.empresa}`] || null
            },
            invoices: [
              {
                empresa: invoice.empresa,
                serie: invoice.serie,
                numero: invoice.numero,
                importe_centavos: invoice.importeCentavos
              }
            ],
            proofs: [],
            transactionNumber: '',
            audit: [{ action: 'creado', at: new Date().toISOString(), actor: 'DEMO-UI' }]
          }
        }
        rows.set(id, payment)
        result = { payment }
      } else result = { payments: [...rows.values()] }
    } else if (url.pathname.startsWith('/api/client/manual-payments/')) {
      const payment = rows.get(url.pathname.split('/').pop())
      assert.ok(payment)
      if (body) {
        assert.ok(body.file.base64)
        payment.estado = 'pendiente_revision'
        payment.version++
        payment.summary.transactionNumber = body.transactionNumber
        payment.summary.proofs.push({
          id: crypto.randomUUID(),
          name: body.file.name,
          size: png.length,
          at: new Date().toISOString()
        })
      }
      result = { payment, whatsappUrl: `https://wa.me/573148943294?text=${encodeURIComponent(payment.referencia)}` }
    } else if (url.pathname === '/api/admin/manual-payments') {
      if (body) {
        const payment = rows.get(body.id)
        assert.equal(body.version, payment.version)
        if (body.action === 'aprobar') {
          assert.equal(body.bankConfirmed, true)
          assert.ok(body.bankReference)
        } else assert.ok(body.note)
        payment.estado = body.action === 'aprobar' ? 'aprobado' : 'rechazado'
        payment.version++
        payment.summary.reviewNote = body.note
        payment.summary.audit.push({
          action: body.action,
          actor: admin.email,
          at: new Date().toISOString(),
          note: body.note
        })
        result = { payment }
      } else result = { payments: [...rows.values()] }
    } else throw new Error('Unexpected API route: ' + url.pathname)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) })
  })
}

async function noOverflow(page) {
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    false,
    'Overflow horizontal'
  )
}

async function capture(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(output, name), fullPage: true })
}

async function verifyQr(page, company) {
  const image = page.getByRole('img', {
    name: `QR bancario de ${company === '002' ? 'Pinturas Idea' : 'Pinturas Industriales'}`
  })
  await image.waitFor()
  await image.evaluate(element => element.decode())
  assert.ok(await image.evaluate(element => element.complete && element.naturalWidth > 0))
  const expectedPath = process.env[`BREB_QR_PATH_${company}`]
  assert.equal(await image.getAttribute('src'), expectedPath)
  const downloaded = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Descargar QR', exact: true }).click()
  const file = await downloaded
  assert.equal(await file.failure(), null)
  assert.equal(
    crypto
      .createHash('sha256')
      .update(fs.readFileSync(await file.path()))
      .digest('hex'),
    crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join('public', expectedPath)))
      .digest('hex')
  )
}

async function main() {
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 1000 }, baseURL })
    await context.addCookies([cookie(client)])
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await routes(page)
    await page.goto('/clientes/facturas')
    await page.getByRole('checkbox', { name: 'Seleccionar factura 1', exact: true }).check()
    await page.getByRole('checkbox', { name: 'Seleccionar factura 2', exact: true }).check()
    await page.getByRole('button', { name: 'Bre-B / QR', exact: true }).click()
    await page.getByRole('button', { name: /Pagar por Bre-B: Pinturas Idea -/ }).waitFor()
    await page.getByRole('button', { name: /Pagar por Bre-B: Pinturas Industriales -/ }).waitFor()
    await capture(page, 'desktop-company-split.png')
    await page.getByRole('button', { name: /Pagar por Bre-B: Pinturas Industriales -/ }).click()
    await page.waitForURL('**/clientes/pagos/manual/**')
    await page.getByLabel('Llave Bre-B', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Llave Bre-B', { exact: true }).inputValue(), '0030458723')
    await verifyQr(page, '003')
    await capture(page, 'desktop-qr-003.png')
    await page.goto('/clientes/facturas')
    await page.getByRole('checkbox', { name: 'Seleccionar factura 1', exact: true }).check()
    await page.getByRole('checkbox', { name: 'Seleccionar factura 2', exact: true }).check()
    await page.getByRole('button', { name: 'Bre-B / QR', exact: true }).click()
    await page.getByRole('button', { name: /Pagar por Bre-B: Pinturas Idea -/ }).click()
    await page.waitForURL('**/clientes/pagos/manual/**')
    await page.getByLabel('Llave Bre-B', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Llave Bre-B', { exact: true }).inputValue(), '0030458194')
    await verifyQr(page, '002')
    await noOverflow(page)
    await capture(page, 'desktop-manual-payment.png')
    await page.setViewportSize({ width: 390, height: 844 })
    await noOverflow(page)
    await capture(page, 'mobile-manual-payment.png')
    await page
      .getByLabel('Comprobante (PNG, JPG o PDF, maximo 3 MB)', { exact: true })
      .setInputFiles({ name: 'comprobante.png', mimeType: 'image/png', buffer: png })
    await page.getByLabel('Numero de transaccion (opcional)').fill('UI-CLIENT-REF')
    await page.getByRole('button', { name: 'Enviar a validacion', exact: true }).click()
    await page.getByText('Pendiente de validacion', { exact: true }).waitFor()
    assert.ok(
      (
        await page.getByRole('link', { name: 'Enviar soporte por WhatsApp', exact: true }).getAttribute('href')
      ).startsWith('https://wa.me/573148943294')
    )
    await page.reload()
    await page.getByText('Pendiente de validacion', { exact: true }).waitFor()

    const adminContext = await browser.newContext({ viewport: { width: 1366, height: 1000 }, baseURL })
    await adminContext.addCookies([cookie(admin)])
    const adminPage = await adminContext.newPage()
    adminPage.on('pageerror', error => errors.push(error.message))
    await routes(adminPage)
    await adminPage.goto('/admin-clientes/pagos-manuales')
    await adminPage.getByRole('button', { name: 'Revisar', exact: true }).click()
    assert.equal(await adminPage.getByRole('button', { name: 'Aprobar pago', exact: true }).isDisabled(), true)
    await adminPage.getByLabel('Observacion (obligatoria al rechazar)').fill('Comprobante ilegible')
    await adminPage.getByRole('button', { name: 'Rechazar comprobante', exact: true }).click()
    await adminPage.getByText('Comprobante rechazado. El cliente podra adjuntar uno nuevo.', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Comprobante rechazado', { exact: true }).waitFor()
    await page
      .getByLabel('Comprobante (PNG, JPG o PDF, maximo 3 MB)', { exact: true })
      .setInputFiles({ name: 'comprobante-corregido.png', mimeType: 'image/png', buffer: png })
    await page.getByRole('button', { name: 'Enviar a validacion', exact: true }).click()
    await page.getByText('Pendiente de validacion', { exact: true }).waitFor()
    await adminPage.getByRole('button', { name: 'Actualizar', exact: true }).click()
    await adminPage.getByRole('button', { name: 'Revisar', exact: true }).click()
    await adminPage.getByLabel('Referencia bancaria verificada').fill('UI-BANK-REF')
    await adminPage.getByRole('checkbox').check()
    await capture(adminPage, 'desktop-admin-review.png')
    await adminPage.setViewportSize({ width: 390, height: 844 })
    await noOverflow(adminPage)
    await capture(adminPage, 'mobile-admin-review.png')
    await adminPage.getByRole('button', { name: 'Aprobar pago', exact: true }).click()
    await adminPage.getByText('Pago aprobado y distribucion por facturas registrada.', { exact: true }).waitFor()
    await page.reload()
    await page.getByText('Pago aprobado', { exact: true }).waitFor()
    await page.goto('/clientes/pagos')
    await page.getByText('Pago aprobado', { exact: true }).waitFor()
    assert.equal(errors.length, 0, errors.join('\n'))
    console.log(
      'OK: seleccion por empresa, carga, persistencia visual, rechazo, reenvio, aprobacion y movil. APIs simuladas.'
    )
    console.log('Capturas: ' + output)
  } finally {
    await browser.close()
  }
}
main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
