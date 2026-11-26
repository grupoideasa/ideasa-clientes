const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

// Ejecuta controladores, sesiones y reglas reales. Solo sustituye Hasura y cartera.
async function createManualPaymentHarness({ invoices, env }) {
  const rows = new Map()
  const modules = new Map()
  const requests = []
  const context = vm.createContext({ Buffer, URL, console, process: { env: { NODE_ENV: 'development' } } })

  function matches(row, where) {
    return Object.entries(where || {}).every(([key, condition]) =>
      key === '_or' ? condition.some(item => matches(row, item)) : row[key] === condition._eq
    )
  }

  async function hasuraRequest(query, variables) {
    if (query.includes('query ManualPayments(')) {
      const result = [...rows.values()]
        .filter(row => matches(row, variables.where))
        .sort((left, right) => right.creado_en.localeCompare(left.creado_en) || right.id.localeCompare(left.id))
        .slice(variables.offset, variables.offset + variables.limit)
      return { pagos_manuales: structuredClone(result) }
    }
    if (query.includes('query ExistingManualPayment('))
      return {
        pagos_manuales: structuredClone(
          [...rows.values()].filter(
            row => row.solicitud_clave === variables.fingerprint && row.documento === variables.document
          )
        )
      }
    if (query.includes('query ManualPayment('))
      return { pagos_manuales_by_pk: structuredClone(rows.get(variables.id) || null) }
    if (query.includes('mutation CreateManualPayment(')) {
      if ([...rows.values()].some(row => row.solicitud_clave === variables.object.solicitud_clave))
        throw new Error('Duplicate request')
      rows.set(variables.object.id, structuredClone(variables.object))
      return { insert_pagos_manuales_one: structuredClone(variables.object) }
    }
    if (query.includes('mutation UpdateManualPayment(')) {
      const row = rows.get(variables.id)
      if (!row || row.version !== variables.version)
        return { update_pagos_manuales: { affected_rows: 0, returning: [] } }
      if (
        variables.changes.transaccion_banco &&
        [...rows.values()].some(
          other =>
            other.id !== row.id &&
            other.empresa === row.empresa &&
            other.transaccion_banco === variables.changes.transaccion_banco
        )
      ) {
        throw new Error('Duplicate bank reference')
      }
      Object.assign(row, structuredClone(variables.changes))
      return { update_pagos_manuales: { affected_rows: 1, returning: [structuredClone(row)] } }
    }
    throw new Error('Consulta fuera del aislamiento de pagos manuales')
  }

  async function load(filename) {
    if (modules.has(filename)) return modules.get(filename)
    const mod = new vm.SourceTextModule(fs.readFileSync(filename, 'utf8'), { context, identifier: filename })
    modules.set(filename, mod)
    await mod.link(async (specifier, parent) => {
      let values
      if (specifier === 'crypto') values = { default: crypto }
      else if (specifier === './hasura') values = { hasuraRequest }
      else if (specifier === './env')
        values = {
          getEnv: (key, fallback = '') => env[key] || fallback,
          requireEnv: key => {
            if (!env[key]) throw new Error('Missing test configuration: ' + key)
            return env[key]
          },
          isProduction: () => false
        }
      else if (specifier === './client-data')
        values = {
          getOpenInvoicesForAccounts: async accounts =>
            invoices.filter(invoice =>
              accounts.some(account => account.empresa === invoice.empresa && account.codCliente === invoice.codCliente)
            )
        }
      if (values)
        return new vm.SyntheticModule(
          Object.keys(values),
          function () {
            Object.entries(values).forEach(([key, value]) => this.setExport(key, value))
          },
          { context }
        )
      return load(path.resolve(path.dirname(parent.identifier), specifier + '.js'))
    })
    return mod
  }

  const handlers = {}
  for (const [name, filename] of Object.entries({
    list: 'src/pages/api/client/manual-payments.js',
    detail: 'src/pages/api/client/manual-payments/[id].js',
    admin: 'src/pages/api/admin/manual-payments.js',
    proof: 'src/pages/api/payments/manual-proof/[id].js'
  })) {
    const mod = await load(path.resolve(filename))
    await mod.evaluate()
    handlers[name] = mod.namespace.default
  }

  async function handle({ url, method = 'GET', headers = {}, body }) {
    const parsed = new URL(url, 'http://localhost')
    const query = Object.fromEntries(parsed.searchParams)
    let handler
    if (parsed.pathname === '/api/client/manual-payments') handler = handlers.list
    else if (parsed.pathname === '/api/admin/manual-payments') handler = handlers.admin
    else if (parsed.pathname.startsWith('/api/client/manual-payments/')) {
      query.id = parsed.pathname.split('/').pop()
      handler = handlers.detail
    } else if (parsed.pathname.startsWith('/api/payments/manual-proof/')) {
      query.id = parsed.pathname.split('/').pop()
      handler = handlers.proof
    } else throw new Error('Ruta no aislada: ' + parsed.pathname)
    const result = { status: 200, headers: {}, body: '' }
    const res = {
      setHeader(key, value) {
        result.headers[key.toLowerCase()] = String(value)
      },
      status(value) {
        result.status = value
        return this
      },
      json(value) {
        result.headers['content-type'] = 'application/json'
        result.body = JSON.stringify(value)
        return this
      },
      send(value) {
        result.body = value
        return this
      }
    }
    await handler({ method, headers, body, query, socket: {} }, res)
    requests.push({ path: parsed.pathname, method, status: result.status })
    return result
  }
  return { handle, rows, requests }
}

module.exports = { createManualPaymentHarness }
