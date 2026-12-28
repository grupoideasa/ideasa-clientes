import crypto from 'crypto'

import { getEnv, portalUrl } from './env'
import { hasuraRequest as request } from './hasura'

const WOMPI_COMPANY_CODES = ['002', '003']

function persistenceError() {
  return Object.assign(
    new Error(
      'No pudimos guardar o verificar el registro del pago. Intenta de nuevo mas tarde; no realices otro pago si ya pagaste.'
    ),
    { status: 503 }
  )
}

async function hasuraRequest(query, variables) {
  try {
    return await request(query, variables, { sensitive: true })
  } catch {
    throw persistenceError()
  }
}

function persistentId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''))
}

function stableId(...parts) {
  const hex = sha256(JSON.stringify(['wompi-persistence-v1', ...parts])).slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function jsonText(value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value

  return JSON.stringify(value)
}

function constantTimeEqual(a, b) {
  const left = Buffer.from(String(a || '').toLowerCase())
  const right = Buffer.from(String(b || '').toLowerCase())

  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function getNestedValue(source, path) {
  return path
    .split('.')
    .reduce((value, key) => (value === undefined || value === null ? undefined : value[key]), source)
}

function getScopedEnv(name, companyCode) {
  const normalizedCompanyCode = String(companyCode || '').trim()

  if (normalizedCompanyCode) {
    const scopedValue = getEnv(`${name}_${normalizedCompanyCode}`)

    if (scopedValue) return scopedValue
  }

  return getEnv(name)
}

function requireScopedEnv(name, companyCode) {
  const value = getScopedEnv(name, companyCode)

  if (!value) {
    const suffix = companyCode ? `_${companyCode}` : ''

    throw new Error(`Missing required environment variable: ${name}${suffix}`)
  }

  return value
}

function getWompiEventSecrets() {
  const secrets = []
  const seen = new Set()

  WOMPI_COMPANY_CODES.forEach(companyCode => {
    const secret = getScopedEnv('WOMPI_EVENTS_SECRET', companyCode)

    if (secret && !seen.has(secret)) {
      secrets.push({ companyCode, secret })
      seen.add(secret)
    }
  })

  const globalSecret = getEnv('WOMPI_EVENTS_SECRET')

  if (globalSecret && !seen.has(globalSecret)) {
    secrets.push({ companyCode: null, secret: globalSecret })
  }

  return secrets
}

function getInvoiceCompanies(invoices) {
  return [
    ...new Set(
      (Array.isArray(invoices) ? invoices : []).map(invoice => String(invoice?.empresa || '').trim()).filter(Boolean)
    )
  ]
}

function resolveSingleCompanyForWompi(invoices) {
  const companies = getInvoiceCompanies(invoices)

  if (companies.length !== 1) {
    throw new Error('Para pagar con Wompi, selecciona facturas de una sola empresa.')
  }

  return companies[0]
}

function validateOrderDetails(details, amountInCents) {
  if (
    !Array.isArray(details) ||
    details.length === 0 ||
    !Number.isSafeInteger(Number(amountInCents)) ||
    Number(amountInCents) <= 0
  ) {
    throw new Error('La orden no tiene un detalle de facturas completo.')
  }
  const company = resolveSingleCompanyForWompi(details)
  const keys = new Set(
    details.map(detail => JSON.stringify([detail.empresa, detail.serie || '', String(detail.numero)]))
  )
  const total = details.reduce((sum, detail) => sum + Number(detail.importe_centavos), 0)
  if (
    !WOMPI_COMPANY_CODES.includes(company) ||
    keys.size !== details.length ||
    details.some(
      detail => !Number.isSafeInteger(Number(detail.importe_centavos)) || Number(detail.importe_centavos) <= 0
    ) ||
    !Number.isSafeInteger(total) ||
    total !== Number(amountInCents)
  ) {
    throw new Error('Las facturas guardadas no coinciden con el total de la orden.')
  }
  return company
}

function buildWompiRedirectUrl({ reference, companyCode }) {
  const configuredPortalUrl = portalUrl()
  const redirectUrl = `${configuredPortalUrl}/clientes/pagos/resultado?provider=wompi&company=${encodeURIComponent(
    companyCode || ''
  )}&reference=${encodeURIComponent(reference)}`

  try {
    const parsedUrl = new URL(redirectUrl)
    const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname)

    if (parsedUrl.protocol !== 'https:' || isLocalHost) return ''

    return redirectUrl
  } catch (error) {
    return ''
  }
}

export function createWompiCheckoutUrl({ reference, amountInCents, currency = 'COP', customer, companyCode }) {
  const publicKey = requireScopedEnv('WOMPI_PUBLIC_KEY', companyCode)
  const integritySecret = requireScopedEnv('WOMPI_INTEGRITY_SECRET', companyCode)
  const redirectUrl = buildWompiRedirectUrl({ reference, companyCode })
  const signature = sha256(`${reference}${amountInCents}${currency}${integritySecret}`)
  const url = new URL('https://checkout.wompi.co/p/')

  url.searchParams.set('public-key', publicKey)
  url.searchParams.set('currency', currency)
  url.searchParams.set('amount-in-cents', String(amountInCents))
  url.searchParams.set('reference', reference)
  url.searchParams.set('signature:integrity', signature)

  if (redirectUrl) url.searchParams.set('redirect-url', redirectUrl)

  if (customer?.email) url.searchParams.set('customer-data:email', customer.email)
  if (customer?.nombre) url.searchParams.set('customer-data:full-name', customer.nombre)
  if (customer?.documento) {
    url.searchParams.set('customer-data:legal-id', customer.documento)
    url.searchParams.set('customer-data:legal-id-type', customer.documento.length > 9 ? 'NIT' : 'CC')
  }

  return {
    checkoutUrl: url.toString(),
    providerPayload: {
      reference,
      amountInCents,
      currency,
      companyCode,
      signature
    }
  }
}

export function validateWompiEvent(req, event) {
  const checksum = req.headers['x-event-checksum'] || event?.signature?.checksum
  const properties = event?.signature?.properties || []

  if (!checksum || !Array.isArray(properties) || !event?.timestamp) return false

  const values = properties.map(property => {
    const normalized = property.startsWith('transaction.') ? `data.${property}` : property

    return getNestedValue(event, normalized)
  })

  if (values.some(value => value === undefined || value === null)) return false

  const signedPayload = `${values.join('')}${event.timestamp}`
  const secrets = getWompiEventSecrets()

  return secrets.some(({ secret }) => constantTimeEqual(sha256(`${signedPayload}${secret}`), checksum))
}

export function generatePaymentReference(identifier) {
  return `IDEASA-${identifier}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
}

export function generateReceiptNumber(reference, transactionId) {
  if (transactionId) {
    return `CP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${sha256(
      JSON.stringify([reference, transactionId])
    )
      .slice(0, 16)
      .toUpperCase()}`
  }
  return `CP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(reference || '')
    .replace(/[^0-9a-zA-Z]/g, '')
    .slice(-8)
    .toUpperCase()}`
}

export async function createPaymentOrder({ codCliente, documento, invoices, provider }) {
  if (!['wompi', 'bold_test'].includes(provider)) throw new Error('Solo Wompi y Bold de pruebas estan habilitados para pagos por pasarela.')

  const amountInCents = invoices.reduce((total, invoice) => total + invoice.importeCentavos, 0)

  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0 || amountInCents > 2147483647) {
    throw new Error('Selecciona al menos una factura con saldo pendiente.')
  }

  const details = invoices.map(invoice => ({
    empresa: invoice.empresa,
    serie: invoice.serie,
    numero: String(invoice.numero),
    importe_centavos: invoice.importeCentavos,
    fecha_vencimiento: invoice.fechaVencimiento
  }))
  validateOrderDetails(details, amountInCents)

  const reference = generatePaymentReference(documento || codCliente)
  const order = await hasuraRequest(
    `
        mutation CreatePaymentOrder($object: ordenes_pago_insert_input!) {
          insert_ordenes_pago_one(object: $object) {
            id
            origen_portal
            cod_cliente
            referencia
            total_centavos
            moneda
            estado
            proveedor_preferido
            creado_en
          }
        }
      `,
    {
      object: {
        cod_cliente: codCliente,
        documento,
        referencia: reference,
        proveedor_preferido: provider,
        origen_portal: 'CLIENTES',
        total_centavos: amountInCents,
        moneda: 'COP',
        estado: 'creada'
      }
    }
  )

  const savedOrder = order.insert_ordenes_pago_one
  if (!persistentId(savedOrder?.id)) throw persistenceError()

  const savedDetails = await hasuraRequest(
    `
        mutation InsertPaymentOrderDetails($objects: [ordenes_pago_detalle_insert_input!]!) {
          insert_ordenes_pago_detalle(objects: $objects) {
            affected_rows
          }
        }
      `,
    {
      objects: details.map(detail => ({
        orden_pago_id: savedOrder.id,
        ...detail
      }))
    }
  )
  if (savedDetails.insert_ordenes_pago_detalle?.affected_rows !== details.length) throw persistenceError()

  return savedOrder
}

export async function getPaymentOrderForClient({ id, codCliente, codClientes }) {
  if (!persistentId(id)) return null
  const allowedCodClientes = Array.isArray(codClientes) && codClientes.length > 0 ? codClientes : [codCliente]
  const data = await hasuraRequest(
    `
        query GetPaymentOrderForClient($id: uniqueidentifier!) {
          ordenes_pago_by_pk(id: $id) {
            id
            origen_portal
            cod_cliente
            referencia
            total_centavos
            moneda
            estado
            proveedor_preferido
          }
        }
      `,
    { id }
  )

  const order = data.ordenes_pago_by_pk

  if (!order || !allowedCodClientes.map(String).includes(String(order.cod_cliente))) return null

  return order
}

export async function listPaymentOrders(codClientes) {
  const ids = Array.isArray(codClientes) ? codClientes.filter(Boolean) : [codClientes].filter(Boolean)

  if (ids.length === 0) return { ordenes: [], pagos: [] }

  const data = await hasuraRequest(
    `
        query ListPaymentOrders($codClientes: [Int!]) {
          ordenes_pago(where: { cod_cliente: { _in: $codClientes } }, order_by: { creado_en: desc }, limit: 30) {
            id
            origen_portal
            referencia
            total_centavos
            moneda
            estado
            proveedor_preferido
            creado_en
          }
          pagos(where: { cod_cliente: { _in: $codClientes } }, order_by: { confirmado_en: desc }, limit: 30) {
            id
            referencia
            proveedor
            transaccion_pasarela_id
            total_centavos
            moneda
            estado
            confirmado_en
            comprobante_numero
            comprobante_pdf_url
          }
        }
      `,
    { codClientes: ids }
  )

  return {
    ordenes: data.ordenes_pago || [],
    pagos: data.pagos || []
  }
}

export async function listAdminPaymentSummary() {
  try {
    const data = await hasuraRequest(`
      query ListAdminPaymentSummary {
        ordenes_pago(order_by: { creado_en: desc }, limit: 30) {
          id
          origen_portal
          cod_cliente
          referencia
          total_centavos
          moneda
          estado
          proveedor_preferido
          creado_en
        }
        pagos(order_by: { confirmado_en: desc }, limit: 30) {
          id
          cod_cliente
          documento
          referencia
          proveedor
          transaccion_pasarela_id
          total_centavos
          moneda
          estado
          confirmado_en
          comprobante_numero
        }
      }
    `)

    return {
      ordenes: data.ordenes_pago || [],
      pagos: data.pagos || []
    }
  } catch (error) {
    console.warn('Admin payment summary unavailable', error.message)

    return {
      ordenes: [],
      pagos: [],
      warning: 'No pudimos consultar pagos recientes en este momento.'
    }
  }
}

export async function getPaymentReceiptByNumber(receiptNumber, codClientes) {
  const safeReceiptNumber = String(receiptNumber || '').replace(/\.pdf$/i, '')

  if (!safeReceiptNumber) return null

  const data = await hasuraRequest(
    `
      query GetPaymentReceiptByNumber($receiptNumber: String!) {
        pagos(where: { comprobante_numero: { _eq: $receiptNumber } }, limit: 1) {
          id
          orden_pago_id
          cod_cliente
          documento
          referencia
          proveedor
          transaccion_pasarela_id
          total_centavos
          moneda
          estado
          confirmado_en
          comprobante_numero
          creado_en
        }
      }
    `,
    { receiptNumber: safeReceiptNumber }
  )
  const payment = data.pagos?.[0]

  if (!payment) return null

  const allowedCodClientes = Array.isArray(codClientes) && codClientes.length > 0 ? codClientes : []

  if (allowedCodClientes.length > 0 && !allowedCodClientes.map(String).includes(String(payment.cod_cliente))) {
    return null
  }

  const details = await getOrderDetails(payment.orden_pago_id)

  return { payment, details }
}

export async function insertPaymentAttempt({ order, provider, checkoutUrl, providerPayload }) {
  if (!persistentId(order?.id) || order.persistenceSkipped || !['wompi', 'bold_test'].includes(provider)) throw persistenceError()
  const data = await hasuraRequest(
    `
        mutation InsertPaymentAttempt($object: intentos_pago_insert_input!) {
          insert_intentos_pago_one(object: $object) {
            id
            checkout_url
            estado
          }
        }
      `,
    {
      object: {
        orden_pago_id: order.id,
        proveedor: provider,
        referencia: order.referencia,
        estado: 'iniciado',
        checkout_url: checkoutUrl,
        respuesta_pasarela: jsonText(providerPayload)
      }
    }
  )

  const attempt = data.insert_intentos_pago_one
  if (!persistentId(attempt?.id) || attempt.checkout_url !== checkoutUrl) throw persistenceError()
  return attempt
}

export async function getPaymentOrderCompanyForWompi(orderId, amountInCents) {
  return validateOrderDetails(await getOrderDetails(orderId), amountInCents)
}

async function getOrderDetails(orderId) {
  if (!persistentId(orderId)) throw persistenceError()
  const data = await hasuraRequest(
    `
        query GetOrderDetails($orderId: uniqueidentifier!) {
          ordenes_pago_detalle(where: { orden_pago_id: { _eq: $orderId } }) {
            id
            empresa
            serie
            numero
            importe_centavos
          }
        }
      `,
    { orderId }
  )

  return data.ordenes_pago_detalle || []
}

async function findGatewayEvent(provider, eventId) {
  const data = await hasuraRequest(
    `query FindGatewayEvent($provider: String!, $eventId: String!) {
    eventos_pasarela(where: { proveedor: { _eq: $provider }, evento_id: { _eq: $eventId } }, limit: 1) {
      id firma_valida payload
    }
  }`,
    { provider, eventId }
  )
  return data.eventos_pasarela?.[0] || null
}

function sameEvent(event, payload, valid) {
  if (!event || event.firma_valida !== valid) return false
  const stored = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map(key => [key, canonical(value[key])])
      )
    return value
  }
  return JSON.stringify(canonical(stored)) === JSON.stringify(canonical(payload))
}

export async function recordGatewayEvent({ provider, eventId, headers, payload, valid }) {
  const existing = await findGatewayEvent(provider, eventId)
  if (existing) {
    if (!sameEvent(existing, payload, valid)) throw new Error('El evento guardado no coincide con la notificacion.')
    return existing
  }
  try {
    const data = await hasuraRequest(
      `
        mutation RecordGatewayEvent($object: eventos_pasarela_insert_input!) {
          insert_eventos_pasarela_one(object: $object) {
            id
          }
        }
      `,
      {
        object: {
          id: stableId('event', provider, eventId),
          proveedor: provider,
          evento_id: eventId,
          headers: jsonText(headers),
          payload: jsonText(payload),
          firma_valida: valid
        }
      }
    )
    const saved = data.insert_eventos_pasarela_one
    if (!persistentId(saved?.id)) throw persistenceError()
    return saved
  } catch (error) {
    const saved = await findGatewayEvent(provider, eventId)
    if (sameEvent(saved, payload, valid)) return saved
    throw error
  }
}

async function findPaymentOrderByReference(reference) {
  const data = await hasuraRequest(
    `
      query FindPaymentOrderByReference($reference: String!) {
        ordenes_pago(where: { referencia: { _eq: $reference } }, limit: 1) {
          id
          origen_portal
          cod_cliente
          documento
          referencia
          total_centavos
          moneda
          estado
          proveedor_preferido
        }
      }
    `,
    { reference }
  )

  return data.ordenes_pago?.[0] || null
}

async function findExistingPayment(provider, gatewayTransactionId) {
  const data = await hasuraRequest(
    `
      query FindExistingPayment($provider: String!, $gatewayTransactionId: String!) {
        pagos(
          where: {
            proveedor: { _eq: $provider }
            transaccion_pasarela_id: { _eq: $gatewayTransactionId }
          }
          limit: 1
        ) {
          id
          orden_pago_id
          referencia
          total_centavos
          moneda
          comprobante_numero
        }
      }
    `,
    { provider, gatewayTransactionId }
  )

  return data.pagos?.[0] || null
}

async function markPaymentAttemptsApproved({ provider, reference, gatewayTransactionId, payload }) {
  const data = await hasuraRequest(
    `
        mutation MarkPaymentAttemptsApproved(
          $provider: String!
          $reference: String!
          $gatewayTransactionId: String!
          $payload: String
          $updatedAt: datetimeoffset!
        ) {
          update_intentos_pago(
            where: {
              proveedor: { _eq: $provider }
              referencia: { _eq: $reference }
            }
            _set: {
              estado: "aprobado"
              transaccion_pasarela_id: $gatewayTransactionId
              respuesta_pasarela: $payload
              actualizado_en: $updatedAt
            }
          ) {
            affected_rows
          }
        }
      `,
    {
      provider,
      reference,
      gatewayTransactionId,
      payload: jsonText(payload),
      updatedAt: new Date().toISOString()
    }
  )
  if (!(data.update_intentos_pago?.affected_rows > 0)) throw persistenceError()
}

async function getPaymentApplications(paymentId) {
  const data = await hasuraRequest(
    `query GetPaymentApplications($paymentId: uniqueidentifier!) {
    pagos_aplicados(where: { pago_id: { _eq: $paymentId } }) {
      id orden_pago_detalle_id empresa serie numero importe_centavos
    }
  }`,
    { paymentId }
  )
  if (!Array.isArray(data.pagos_aplicados)) throw persistenceError()
  return data.pagos_aplicados
}

function missingApplications(applications, details) {
  const found = new Set()
  for (const application of applications) {
    const detail = details.find(item =>
      application.orden_pago_detalle_id
        ? item.id === application.orden_pago_detalle_id
        : item.empresa === application.empresa &&
          (item.serie || '') === (application.serie || '') &&
          String(item.numero) === String(application.numero)
    )
    if (
      !detail ||
      found.has(detail.id) ||
      detail.empresa !== application.empresa ||
      (detail.serie || '') !== (application.serie || '') ||
      String(detail.numero) !== String(application.numero) ||
      Number(detail.importe_centavos) !== Number(application.importe_centavos)
    ) {
      throw new Error('La distribucion guardada del pago no coincide con las facturas. Requiere revision.')
    }
    found.add(detail.id)
  }
  return details.filter(detail => !found.has(detail.id))
}

async function ensurePaymentApplications(payment, details) {
  const missing = missingApplications(await getPaymentApplications(payment.id), details)
  if (!missing.length) return
  try {
    const result = await hasuraRequest(
      `mutation InsertPaymentApplications($objects: [pagos_aplicados_insert_input!]!) {
      insert_pagos_aplicados(objects: $objects) { affected_rows }
    }`,
      {
        objects: missing.map(detail => ({
          id: stableId('application', payment.id, detail.id),
          pago_id: payment.id,
          orden_pago_detalle_id: detail.id,
          empresa: detail.empresa,
          serie: detail.serie,
          numero: detail.numero,
          importe_centavos: detail.importe_centavos
        }))
      }
    )
    if (result.insert_pagos_aplicados?.affected_rows !== missing.length) throw persistenceError()
  } catch (error) {
    // Un reintento concurrente o una respuesta perdida puede haber guardado los cruces.
    if (missingApplications(await getPaymentApplications(payment.id), details).length) throw error
  }
}

export async function registerApprovedPayment({
  provider,
  reference,
  gatewayTransactionId,
  amountInCents,
  currency = 'COP',
  rawPayload
}) {
  if (provider !== 'wompi' || !reference || !gatewayTransactionId || gatewayTransactionId === 'undefined') {
    throw new Error('La notificacion del pago esta incompleta.')
  }
  const order = await findPaymentOrderByReference(reference)
  if (!order || order.proveedor_preferido !== 'wompi')
    throw new Error('La referencia de pago no existe o no pertenece a Wompi.')

  if (Number(order.total_centavos) !== Number(amountInCents) || order.moneda !== currency) {
    throw new Error('El monto o la moneda del pago no coinciden con la orden.')
  }

  const details = await getOrderDetails(order.id)
  validateOrderDetails(details, order.total_centavos)
  let payment = await findExistingPayment(provider, gatewayTransactionId)

  const receiptNumber = generateReceiptNumber(reference, gatewayTransactionId)
  const receiptGeneratedAt = new Date().toISOString()
  if (!payment) {
    try {
      const paymentData = await hasuraRequest(
        `
      mutation InsertApprovedPayment($object: pagos_insert_input!) {
        insert_pagos_one(object: $object) {
          id
          comprobante_numero
        }
      }
    `,
        {
          object: {
            id: stableId('payment', provider, gatewayTransactionId),
            orden_pago_id: order.id,
            cod_cliente: order.cod_cliente,
            documento: order.documento,
            referencia: reference,
            proveedor: provider,
            transaccion_pasarela_id: gatewayTransactionId,
            total_centavos: amountInCents,
            moneda: currency,
            estado: 'aprobado',
            confirmado_en: new Date().toISOString(),
            comprobante_numero: receiptNumber,
            comprobante_pdf_path: `/api/payments/receipts/${receiptNumber}.pdf`,
            comprobante_pdf_url: `/api/payments/receipts/${receiptNumber}.pdf`,
            comprobante_generado_en: receiptGeneratedAt,
            payload_pasarela: jsonText(rawPayload)
          }
        }
      )
      if (!persistentId(paymentData.insert_pagos_one?.id)) throw persistenceError()
      // Leer tambien los campos de identidad para verificar cualquier reintento.
      payment = await findExistingPayment(provider, gatewayTransactionId)
    } catch (error) {
      payment = await findExistingPayment(provider, gatewayTransactionId)
      if (!payment) throw error
    }
  }
  if (
    !payment ||
    payment.orden_pago_id !== order.id ||
    payment.referencia !== reference ||
    Number(payment.total_centavos) !== Number(amountInCents) ||
    payment.moneda !== currency
  ) {
    throw new Error('La transaccion guardada no coincide con la orden de pago.')
  }
  await ensurePaymentApplications(payment, details)
  await markPaymentAttemptsApproved({ provider, reference, gatewayTransactionId, payload: rawPayload })
  const updated = await hasuraRequest(
    `
      mutation MarkOrderPaid($id: uniqueidentifier!, $updatedAt: datetimeoffset!) {
        update_ordenes_pago_by_pk(
          pk_columns: { id: $id }
          _set: { estado: "pago_confirmado", actualizado_en: $updatedAt }
        ) {
          id
        }
      }
    `,
    { id: order.id, updatedAt: new Date().toISOString() }
  )

  if (updated.update_ordenes_pago_by_pk?.id !== order.id) throw persistenceError()

  return payment
}
