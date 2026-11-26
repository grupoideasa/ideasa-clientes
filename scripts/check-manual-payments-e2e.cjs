/* Solo local. Navegador -> controladores y sesiones reales -> cartera/base aisladas.
 * No conecta a Hasura, bancos o WhatsApp, ni crea pagos en la base real.
 */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createManualPaymentHarness } = require('./manual-payment-harness.cjs')
require('@next/env').loadEnvConfig(process.cwd())
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
const baseURL = process.env.MANUAL_TEST_URL || 'http://localhost:3000'
const { hostname } = new URL(baseURL)
if (!['localhost', '127.0.0.1'].includes(hostname)) throw new Error('Solo se permite un servidor local.')
const output = path.join(os.tmpdir(), 'ideasa-manual-payments-e2e')
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5FAAAAAASUVORK5CYII=',
  'base64'
)
const invoices = ['002', '003'].map((empresa, index) => ({
  empresa,
  empresaNombre: index ? 'Pinturas Industriales' : 'Pinturas Idea',
  codCliente: -1002 - index,
  serie: 'QA',
  numero: String(index + 1),
  id: `QA-${empresa}`,
  importeCentavos: index ? 234567 : 125000,
  importe: index ? 2345.67 : 1250,
  fechaDocumento: '2026-11-01',
  fechaVencimiento: '2026-11-30'
}))
const client = {
  documento: 'QA-AISLADO',
  nombre: 'Cliente QA aislado',
  codCliente: -1002,
  roles: ['cliente'],
  accounts: invoices.map(invoice => ({ empresa: invoice.empresa, codCliente: invoice.codCliente }))
}
const admin = {
  nombre: 'Administrador QA aislado',
  email: 'qa@example.test',
  codVendedor: -1,
  roles: ['admin_clientes']
}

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

function auth(session) {
  return { cookie: `ideasa_cliente_session=${cookie(session).value}` }
}

async function main() {
  fs.mkdirSync(output, { recursive: true })
  const env = Object.fromEntries(
    [
      'CLIENT_SESSION_SECRET',
      'BREB_KEY_002',
      'BREB_KEY_003',
      'BREB_QR_PATH_002',
      'BREB_QR_PATH_003',
      'MANUAL_PAYMENTS_WHATSAPP'
    ].map(key => [key, process.env[key]])
  )
  const harness = await createManualPaymentHarness({ invoices, env })
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' })
  const errors = []
  const result = { mode: 'Datos y almacenamiento aislados; API, sesiones y reglas reales', companies: {}, security: {} }
  try {
    async function makePage(session, mobile = false) {
      const context = await browser.newContext({
        baseURL,
        viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 1000 }
      })
      await context.addCookies([cookie(session)])
      // Interceptar en el contexto tambien cubre descargas y ventanas nuevas.
      await context.route('**/api/**', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (
          url.pathname === '/api/client/me' ||
          url.pathname === '/api/client/invoices' ||
          url.pathname === '/api/client/payment-orders'
        ) {
          const payload = url.pathname.endsWith('/me')
            ? { client, finance: {} }
            : url.pathname.endsWith('/invoices')
            ? { invoices }
            : { ordenes: [], pagos: [] }
          return route.fulfill({ contentType: 'application/json', body: JSON.stringify(payload) })
        }
        const response = await harness.handle({
          url: request.url(),
          method: request.method(),
          headers: await request.allHeaders(),
          body: request.method() === 'POST' ? request.postDataJSON() : undefined
        })
        return route.fulfill(response)
      })
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(error.message))
      return page
    }
    const page = await makePage(client)
    const adminPage = await makePage(admin)
    const urls = {}
    const ids = {}
    async function snapshot(target, filename) {
      await target.evaluate(() => window.scrollTo(0, 0))
      assert.equal(await target.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await target.screenshot({ path: path.join(output, filename), fullPage: true })
    }
    async function upload(company, corrected = false) {
      await page.getByLabel('Comprobante (PNG, JPG o PDF, maximo 3 MB)', { exact: true }).setInputFiles({
        name: `qa-${company}${corrected ? '-corregido' : ''}.png`,
        mimeType: 'image/png',
        buffer: png
      })
      await page.getByLabel('Numero de transaccion (opcional)').fill(company === '002' ? 'QA-CLIENTE-002' : '')
      await page.getByRole('button', { name: 'Enviar a validacion', exact: true }).click()
      await page.getByText('Pendiente de validacion', { exact: true }).waitFor()
    }
    async function openReview(company) {
      await adminPage.goto('/admin-clientes/pagos-manuales')
      const row = adminPage.getByRole('row').filter({ hasText: harness.rows.get(ids[company]).referencia })
      await row.getByRole('button', { name: 'Revisar', exact: true }).click()
      await adminPage.getByLabel('Referencia bancaria verificada').waitFor()
    }
    async function checkState(company, state) {
      assert.equal(harness.rows.get(ids[company]).estado, state)
    }

    for (const invoice of invoices) {
      const company = invoice.empresa
      await page.goto('/clientes/facturas')
      assert.equal(await page.getByRole('button', { name: 'Mercado Pago', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Wompi', exact: true }).count(), 1)
      for (const selected of invoices)
        await page.getByRole('checkbox', { name: `Seleccionar factura ${selected.numero}`, exact: true }).check()
      await page.getByRole('button', { name: 'Bre-B / QR', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: /Pagar por Bre-B:/ }).count(), 2)
      await page.getByRole('button', { name: new RegExp(`Pagar por Bre-B: ${invoice.empresaNombre} -`) }).click()
      await page.waitForURL('**/clientes/pagos/manual/**')
      await page.getByText('Pendiente de comprobante', { exact: true }).waitFor()
      ids[company] = page.url().split('/').pop()
      urls[company] = page.url()
      const stored = harness.rows.get(ids[company])
      assert.equal(stored.total_centavos, invoice.importeCentavos)
      const summary = JSON.parse(stored.resumen)
      assert.equal(summary.invoices.length, 1)
      assert.equal(summary.invoices[0].empresa, company)
      assert.equal(await page.getByLabel('Llave Bre-B', { exact: true }).inputValue(), env[`BREB_KEY_${company}`])
      const qr = page.getByRole('img', { name: `QR bancario de ${invoice.empresaNombre}` })
      await qr.evaluate(element => element.decode())
      assert.equal(await qr.getAttribute('src'), env[`BREB_QR_PATH_${company}`])
      const qrDownload = page.waitForEvent('download')
      await page.getByRole('link', { name: 'Descargar QR', exact: true }).click()
      assert.deepEqual(
        fs.readFileSync(await (await qrDownload).path()),
        fs.readFileSync(path.join('public', env[`BREB_QR_PATH_${company}`]))
      )
      if (company === '003') await page.setViewportSize({ width: 390, height: 844 })
      await snapshot(page, `${company}-01-pendiente-comprobante.png`)
      // Un archivo invalido no debe convertir la orden en pendiente de revision.
      await page
        .getByLabel('Comprobante (PNG, JPG o PDF, maximo 3 MB)', { exact: true })
        .setInputFiles({ name: 'incorrecto.png', mimeType: 'image/png', buffer: Buffer.from('NOT-AN-IMAGE') })
      await page.getByRole('button', { name: 'Enviar a validacion', exact: true }).click()
      await page.getByText('Solo se admiten archivos PNG, JPG o PDF con formato valido.', { exact: true }).waitFor()
      await checkState(company, 'pendiente_comprobante')
      await upload(company)
      const pending = harness.rows.get(ids[company])
      for (const attempt of [
        { action: 'aprobar', version: pending.version },
        { action: 'rechazar', version: pending.version },
        { action: 'aprobar', version: pending.version - 1, bankConfirmed: true, bankReference: 'QA-OBSOLETO' }
      ]) {
        const response = await harness.handle({
          url: '/api/admin/manual-payments',
          method: 'POST',
          headers: auth(admin),
          body: { id: pending.id, ...attempt }
        })
        assert.equal(response.status, attempt.version === pending.version ? 400 : 409)
        await checkState(company, 'pendiente_revision')
      }
      const whatsapp = new URL(
        await page.getByRole('link', { name: 'Enviar soporte por WhatsApp', exact: true }).getAttribute('href')
      )
      assert.equal(whatsapp.pathname, '/' + env.MANUAL_PAYMENTS_WHATSAPP)
      assert.ok(whatsapp.searchParams.get('text').includes(stored.referencia))
      assert.ok(whatsapp.searchParams.get('text').includes(`Empresa: ${company}`))
      await page.reload()
      await page.getByText('Pendiente de validacion', { exact: true }).waitFor()
      await snapshot(page, `${company}-02-pendiente-validacion.png`)
      result.companies[company] = {
        totalCentavos: stored.total_centavos,
        selection: 'OK',
        qr: 'OK',
        invalidFile: 'rechazado',
        upload: 'OK',
        whatsappReference: 'OK'
      }
    }

    for (const invoice of invoices) {
      const company = invoice.empresa
      const other = company === '002' ? '003' : '002'
      const otherState = harness.rows.get(ids[other]).estado
      await openReview(company)
      assert.equal(await adminPage.getByRole('button', { name: 'Aprobar pago', exact: true }).isDisabled(), true)
      assert.equal(
        await adminPage.getByRole('button', { name: 'Rechazar comprobante', exact: true }).isDisabled(),
        true
      )
      const proofDownload = adminPage.waitForEvent('download')
      await adminPage.getByRole('link', { name: `qa-${company}.png`, exact: true }).click()
      assert.deepEqual(fs.readFileSync(await (await proofDownload).path()), png)
      await adminPage.getByLabel('Observacion (obligatoria al rechazar)').fill(`QA ${company}: comprobante ilegible`)
      await adminPage.getByRole('button', { name: 'Rechazar comprobante', exact: true }).click()
      await adminPage
        .getByText('Comprobante rechazado. El cliente podra adjuntar uno nuevo.', { exact: true })
        .waitFor()
      await checkState(company, 'rechazado')
      await checkState(other, otherState)
      await page.goto(urls[company])
      await page.getByText('Comprobante rechazado', { exact: true }).waitFor()
      await page.getByText(`QA ${company}: comprobante ilegible`, { exact: true }).waitFor()
      await snapshot(page, `${company}-03-rechazado.png`)
      await upload(company, true)
      await openReview(company)
      assert.equal(await adminPage.getByRole('link', { name: new RegExp(`qa-${company}.*png`) }).count(), 2)
      assert.equal(await adminPage.getByRole('link', { name: new RegExp(`qa-${other}.*png`) }).count(), 0)
      await adminPage.getByLabel('Referencia bancaria verificada').fill(`QA-BANCO-${company}`)
      assert.equal(await adminPage.getByRole('button', { name: 'Aprobar pago', exact: true }).isDisabled(), true)
      await adminPage.getByRole('checkbox').check()
      if (company === '003') await adminPage.setViewportSize({ width: 390, height: 844 })
      await snapshot(adminPage, `${company}-04-admin-revision.png`)
      const reviewButton = await adminPage.getByRole('button', { name: 'Revisar', exact: true }).first().boundingBox()
      assert.ok(reviewButton.x >= 0 && reviewButton.x + reviewButton.width <= (await adminPage.viewportSize()).width)
      await adminPage.getByRole('button', { name: 'Aprobar pago', exact: true }).click()
      await adminPage.getByText('Pago aprobado y distribucion por facturas registrada.', { exact: true }).waitFor()
      await checkState(company, 'aprobado')
      await checkState(other, otherState)
      const repeatedApproval = await harness.handle({
        url: '/api/admin/manual-payments',
        method: 'POST',
        headers: auth(admin),
        body: {
          id: ids[company],
          action: 'aprobar',
          version: harness.rows.get(ids[company]).version,
          bankConfirmed: true,
          bankReference: `QA-BANCO-${company}`
        }
      })
      assert.equal(repeatedApproval.status, 409)
      const final = JSON.parse(harness.rows.get(ids[company]).resumen)
      assert.equal(final.proofs.length, 2)
      assert.equal(
        final.applications.reduce((sum, item) => sum + item.importe_centavos, 0),
        invoice.importeCentavos
      )
      assert.ok(final.applications.every(item => item.empresa === company))
      assert.deepEqual(
        final.audit.map(event => event.action),
        ['creado', 'comprobante_recibido', 'rechazar', 'comprobante_recibido', 'aprobar']
      )
      await page.goto(urls[company])
      await page.getByText('Pago aprobado', { exact: true }).waitFor()
      assert.equal(await page.locator('#payment-proof').count(), 0)
      await snapshot(page, `${company}-05-aprobado.png`)
      Object.assign(result.companies[company], {
        rejection: 'OK',
        resubmission: 'OK',
        adminDownload: 'OK',
        approval: 'OK',
        audit: 'OK',
        isolation: 'OK'
      })
      console.log(`OK ${company}: seleccion, comprobante, rechazo, reenvio, descarga privada y aprobacion.`)
    }

    await page.goto('/clientes/pagos')
    await page.getByRole('link', { name: 'Ver pago', exact: true }).first().waitFor()
    assert.equal(await page.getByText('Pago aprobado', { exact: true }).count(), 2)
    for (const link of await page.getByRole('link', { name: 'Ver pago', exact: true }).all()) {
      const box = await link.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= (await page.viewportSize()).width)
    }
    await snapshot(page, 'ambas-empresas-historial.png')
    const proof = JSON.parse(harness.rows.get(ids['003']).resumen).proofs[0].id
    const foreignClient = { ...client, documento: 'QA-OTRO-CLIENTE' }
    const only002 = { ...client, accounts: [client.accounts[0]] }
    for (const session of [foreignClient, only002]) {
      assert.equal(
        (await harness.handle({ url: `/api/client/manual-payments/${ids['003']}`, headers: auth(session) })).status,
        404
      )
      assert.equal(
        (
          await harness.handle({
            url: `/api/payments/manual-proof/${ids['003']}?proof=${proof}`,
            headers: auth(session)
          })
        ).status,
        404
      )
    }
    assert.equal(
      (
        await harness.handle({
          url: '/api/admin/manual-payments',
          method: 'POST',
          headers: auth(client),
          body: { id: ids['003'], action: 'aprobar' }
        })
      ).status,
      401
    )
    assert.equal(
      (
        await harness.handle({
          url: '/api/client/manual-payments',
          method: 'POST',
          headers: auth(only002),
          body: { invoices: [invoices[1]] }
        })
      ).status,
      403
    )
    assert.equal(
      (
        await harness.handle({
          url: '/api/client/manual-payments',
          method: 'POST',
          headers: auth(client),
          body: { invoices }
        })
      ).status,
      400
    )
    assert.equal((await harness.handle({ url: '/api/client/manual-payments' })).status, 401)
    result.security = {
      foreignClient: 'denegado',
      wrongCompany: 'denegado',
      clientApproval: 'denegado',
      mixedInvoices: 'denegado',
      noSession: 'denegado'
    }
    assert.equal(errors.length, 0, errors.join('\n'))
    result.browserErrors = errors
    result.requests = harness.requests
    fs.writeFileSync(path.join(output, 'resultado.json'), JSON.stringify(result, null, 2))
    console.log('OK: aislamiento entre empresas/clientes, permisos, historial y pantallas de computador/celular.')
    console.log('Sin transferencias, mensajes de WhatsApp ni escrituras en la base real.')
    console.log('Evidencias: ' + output)
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
