/* Pruebas aisladas: no crean transferencias ni registros en la base real. */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')

async function main() {
  const rows = new Map()
  const documents = []
  const client = {
    documento: 'TEST-CLIENT',
    nombre: 'Cliente de prueba',
    roles: ['cliente'],
    accounts: [
      { empresa: '002', codCliente: 12 },
      { empresa: '003', codCliente: 13 }
    ]
  }
  const admin = { email: 'admin@example.test', roles: ['admin_clientes'] }
  const env = { BREB_KEY_002: '0030458194', BREB_KEY_003: '0030458723', MANUAL_PAYMENTS_WHATSAPP: '573148943294' }
  const invoices = ['002', '003'].map((empresa, index) => ({
    empresa,
    codCliente: 12 + index,
    serie: 'F',
    numero: index + 1,
    importeCentavos: 125000
  }))
  function matches(row, where) {
    return Object.entries(where || {}).every(([key, value]) =>
      key === '_or' ? value.some(condition => matches(row, condition)) : row[key] === value._eq
    )
  }
  async function fakeHasura(query, variables) {
    documents.push({ query, variables })
    if (query.includes('query ManualPayments('))
      return {
        pagos_manuales: [...rows.values()].filter(row => matches(row, variables.where)).map(row => structuredClone(row))
      }
    if (query.includes('query ManualPayment('))
      return { pagos_manuales_by_pk: structuredClone(rows.get(variables.id) || null) }
    if (query.includes('query ExistingManualPayment('))
      return {
        pagos_manuales: [...rows.values()]
          .filter(row => row.solicitud_clave === variables.fingerprint && row.documento === variables.document)
          .map(row => structuredClone(row))
      }
    if (query.includes('mutation CreateManualPayment(')) {
      if ([...rows.values()].some(row => row.solicitud_clave === variables.object.solicitud_clave)) {
        throw new Error('Unique request fingerprint')
      }
      rows.set(variables.object.id, structuredClone(variables.object))
      return { insert_pagos_manuales_one: structuredClone(variables.object) }
    }
    if (query.includes('mutation UpdateManualPayment(')) {
      const row = rows.get(variables.id)
      if (row.version !== variables.version) return { update_pagos_manuales: { affected_rows: 0, returning: [] } }
      if (
        variables.changes.transaccion_banco &&
        [...rows.values()].some(
          other =>
            other.id !== row.id &&
            other.empresa === row.empresa &&
            other.transaccion_banco === variables.changes.transaccion_banco
        )
      ) {
        throw new Error('Unique bank reference')
      }
      Object.assign(row, structuredClone(variables.changes))
      return { update_pagos_manuales: { affected_rows: 1, returning: [structuredClone(row)] } }
    }
    throw new Error('Unexpected query')
  }
  const context = vm.createContext({ Buffer, console, URL, process: { env: {} } })
  const cache = new Map()
  async function moduleFor(filename) {
    if (cache.has(filename)) return cache.get(filename)
    const mod = new vm.SourceTextModule(fs.readFileSync(filename, 'utf8'), { context, identifier: filename })
    cache.set(filename, mod)
    await mod.link(async (specifier, parent) => {
      let values
      if (specifier === 'crypto') values = { default: crypto }
      else if (specifier === './env') values = { getEnv: (key, fallback = '') => env[key] || fallback }
      else if (specifier === './hasura') values = { hasuraRequest: fakeHasura }
      else if (specifier === './client-data')
        values = {
          getOpenInvoicesForAccounts: async accounts =>
            invoices.filter(invoice =>
              accounts.some(a => a.empresa === invoice.empresa && a.codCliente === invoice.codCliente)
            )
        }
      else if (specifier.endsWith('/api'))
        values = {
          allowMethods: (req, res, methods) => {
            if (methods.includes(req.method)) return true
            res.status(405).json({})
            return false
          },
          requireClientSession: (req, res) => {
            if (req.session?.roles.includes('cliente') || req.session?.roles.includes('admin_clientes'))
              return req.session
            res.status(401).json({})
            return null
          },
          requireAdminSession: (req, res) => {
            if (req.session?.roles.includes('admin_clientes')) return req.session
            res.status(401).json({})
            return null
          }
        }
      if (values)
        return new vm.SyntheticModule(
          Object.keys(values),
          function () {
            Object.entries(values).forEach(([key, value]) => this.setExport(key, value))
          },
          { context }
        )
      return moduleFor(path.resolve(path.dirname(parent.identifier), specifier + '.js'))
    })
    return mod
  }
  const mod = await moduleFor(path.resolve('src/lib/server/manual-payments.js'))
  await mod.evaluate()
  const api = mod.namespace
  await assert.rejects(api.createManualPayment(client, invoices), /una sola empresa/)
  await assert.rejects(api.createManualPayment(client, [{ empresa: '002', numero: 'unowned' }]), /sin saldo/)
  const p2 = await api.createManualPayment(client, [invoices[0]])
  const simultaneous = await Promise.all([
    api.createManualPayment(client, [invoices[1]]),
    api.createManualPayment(client, [invoices[1]])
  ])
  const p3 = simultaneous[0]
  assert.equal(p3.id, simultaneous[1].id)
  assert.equal(p2.summary.destination.key, '0030458194')
  assert.equal(p3.summary.destination.key, '0030458723')
  assert.equal(p2.total_centavos, 125000)
  assert.equal((await api.createManualPayment(client, [invoices[0]])).id, p2.id)
  assert.equal((await api.listManualPayments({ ...client, documento: 'OTHER' })).length, 0)
  await assert.rejects(
    api.getManualPayment(p2.id, { ...client, accounts: [{ codCliente: 12, empresa: '003' }] }),
    /no encontrado/
  )
  assert.equal(api.ownsManualPayment({ ...client, documento: 'OTHER' }, p2), false)
  const png = {
    name: 'receipt.png',
    type: 'image/png',
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5FAAAAAASUVORK5CYII='
  }
  assert.throws(() => api.validateManualProof({ ...png, type: 'application/pdf' }), /formato valido/)
  assert.throws(
    () => api.validateManualProof({ ...png, base64: Buffer.from('<svg/>').toString('base64') }),
    /formato valido/
  )
  assert.throws(() => api.validateManualProof({ ...png, base64: '!' }), /no valido/)
  assert.throws(() => api.validateManualProof({ ...png, base64: 'a'.repeat(5 * 1024 * 1024) }), /3 MB/)
  const upload = await api.uploadManualProof(p2.id, client, { file: png, transactionNumber: 'CLIENT-REF' })
  assert.equal(upload.estado, 'pendiente_revision')
  assert.equal(upload.summary.proofs.length, 1)
  assert.equal('soportes' in upload, false)
  assert.equal('base64' in upload.summary.proofs[0], false)
  await assert.rejects(api.uploadManualProof(p2.id, client, { file: png }), /en revision/)
  await assert.rejects(
    api.reviewManualPayment(p2.id, admin, { action: 'aprobar', version: upload.version }),
    /Confirma/
  )
  await assert.rejects(api.reviewManualPayment(p2.id, admin, { action: 'rechazar', version: upload.version }), /motivo/)
  const rejected = await api.reviewManualPayment(p2.id, admin, {
    action: 'rechazar',
    version: upload.version,
    note: 'No se ve el monto'
  })
  assert.equal(rejected.estado, 'rechazado')
  const resubmitted = await api.uploadManualProof(p2.id, client, { file: png })
  assert.equal(resubmitted.summary.proofs.length, 2)
  const approval = { action: 'aprobar', version: resubmitted.version, bankConfirmed: true, bankReference: 'BANK-1' }
  const first = api.reviewManualPayment(p2.id, admin, approval)
  const second = api.reviewManualPayment(p2.id, admin, approval)
  const results = await Promise.allSettled([first, second])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const approved = await api.getManualPayment(p2.id, client)
  assert.equal(approved.estado, 'aprobado')
  assert.equal((await api.createManualPayment(client, [invoices[0]])).id, approved.id)
  assert.equal(approved.summary.applications[0].empresa, '002')
  invoices.push({ ...invoices[0], numero: 99 })
  const another = await api.createManualPayment(client, [invoices[2]])
  const anotherProof = await api.uploadManualProof(another.id, client, { file: png })
  await assert.rejects(
    api.reviewManualPayment(another.id, admin, {
      action: 'aprobar',
      version: anotherProof.version,
      bankConfirmed: true,
      bankReference: 'BANK-1'
    }),
    /Unique bank reference/
  )
  assert.equal(
    approved.summary.applications.reduce((sum, invoice) => sum + invoice.importe_centavos, 0),
    approved.total_centavos
  )
  await assert.rejects(api.reviewManualPayment(p2.id, admin, approval), /ya fue revisado/)
  const payload = api.manualPaymentResponse(approved)
  env.BREB_QR_PATH_002 = '/images/payments/breb-002-bancolombia-v1.jpeg'
  assert.equal(api.manualPaymentResponse(approved).payment.summary.destination.qr, env.BREB_QR_PATH_002)
  assert.equal(approved.summary.destination.qr, null)
  env.BREB_KEY_002 = 'DIFFERENT-KEY'
  assert.equal(api.manualPaymentResponse(approved).payment.summary.destination.qr, null)
  env.BREB_KEY_002 = '0030458194'
  const savedQr = {
    ...approved,
    summary: {
      ...approved.summary,
      destination: { ...approved.summary.destination, qr: '/images/payments/original.png' }
    }
  }
  assert.equal(api.manualPaymentResponse(savedQr).payment.summary.destination.qr, '/images/payments/original.png')
  assert.equal(new URL(payload.whatsappUrl).pathname, '/573148943294')
  assert.ok(new URL(payload.whatsappUrl).searchParams.get('text').includes(approved.referencia))
  delete env.BREB_KEY_003
  await assert.rejects(api.createManualPayment(client, [invoices[1]]), /no esta configurado/)

  for (const filename of [
    'src/pages/api/admin/manual-payments.js',
    'src/pages/api/client/manual-payments.js',
    'src/pages/api/payments/manual-proof/[id].js'
  ]) {
    const route = await moduleFor(path.resolve(filename))
    await route.evaluate()
    const res = {
      statusCode: 0,
      setHeader() {},
      status(value) {
        this.statusCode = value
        return this
      },
      json() {
        return this
      }
    }
    await route.namespace.default(
      { method: 'GET', headers: {}, query: {}, session: filename.includes('/admin/') ? client : null },
      res
    )
    assert.equal(res.statusCode, 401)
  }
  if (process.argv.includes('--live')) {
    require('@next/env').loadEnvConfig(process.cwd())
    for (const { query, variables } of documents) {
      const skipped = query.replace(
        /(\b(?:insert_pagos_manuales_one|update_pagos_manuales)\([^]*?\))\s*\{/,
        '$1 @skip(if: true) {'
      )
      if (!query.startsWith('mutation')) continue
      const response = await fetch(process.env.HASURA_GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.HASURA_ADMIN_SECRET },
        body: JSON.stringify({ query: skipped, variables }),
        signal: AbortSignal.timeout(30000)
      })
      const result = await response.json()
      assert.ok(!result.errors, JSON.stringify(result.errors))
    }
    console.log('OK: mutaciones validadas contra Hasura con @skip, sin escrituras de pagos.')
  }
  console.log('OK: empresas, propiedad, montos, comprobantes, rechazo/reenvio, concurrencia, WhatsApp y permisos API.')
}
main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
