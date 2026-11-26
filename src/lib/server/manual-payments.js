import crypto from 'crypto'

import { getEnv } from './env'
import { hasuraRequest as request } from './hasura'
import { getOpenInvoicesForAccounts } from './client-data'
import { MAX_PROOF_BYTES, MAX_PROOFS, manualWhatsAppUrl } from '../manual-payments'

const companies = { '002': 'Pinturas Idea', '003': 'Pinturas Industriales' }
const fields =
  'id cod_cliente documento empresa referencia total_centavos moneda estado version resumen creado_en actualizado_en transaccion_banco'

function hasuraRequest(query, variables) {
  return request(query, variables, { sensitive: true })
}

export function manualError(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function manualDestination(company) {
  if (!companies[company]) throw manualError('Empresa no valida.')
  const key = getEnv(`BREB_KEY_${company}`)
  const phone = getEnv('MANUAL_PAYMENTS_WHATSAPP').replace(/\D/g, '')
  const qr = getEnv(`BREB_QR_PATH_${company}`)
  if (!key || !/^57\d{10}$/.test(phone)) throw manualError('El pago manual de esta empresa no esta configurado.', 503)
  if (qr && !/^\/images\/payments\/[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/.test(qr)) {
    throw manualError('La imagen QR de la empresa no esta configurada correctamente.', 503)
  }
  return { key, phone, qr: qr || null, companyName: companies[company] }
}

function mapPayment(row) {
  if (!row) return null
  const { resumen, soportes, ...payment } = row
  return { ...payment, summary: JSON.parse(resumen) }
}

export function ownsManualPayment(session, payment) {
  if (!payment) return false
  const accounts = Array.isArray(session.accounts) ? session.accounts : []
  return (
    String(session.documento || '') === payment.documento &&
    accounts.some(
      account => String(account.codCliente) === String(payment.cod_cliente) && account.empresa === payment.empresa
    )
  )
}

export async function getManualPayment(id, session, admin = false, includeProofs = false) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw manualError('Pago no encontrado.', 404)
  const data = await hasuraRequest(
    `query ManualPayment($id: uniqueidentifier!) {
    pagos_manuales_by_pk(id: $id) { ${fields} ${includeProofs ? 'soportes' : ''} }
  }`,
    { id }
  )
  const row = data.pagos_manuales_by_pk
  const payment = mapPayment(row)
  if (!payment || (!admin && !ownsManualPayment(session, payment))) throw manualError('Pago no encontrado.', 404)
  return includeProofs ? { payment, proofs: JSON.parse(row.soportes) } : payment
}

export async function listManualPayments(session, admin = false, options = {}) {
  const accounts = Array.isArray(session.accounts) ? session.accounts : []
  if (!admin && (!accounts.length || !session.documento)) return []
  const where = admin
    ? {}
    : {
        documento: { _eq: session.documento },
        _or: accounts.map(account => ({ cod_cliente: { _eq: account.codCliente }, empresa: { _eq: account.empresa } }))
      }
  if (admin && options.state) where.estado = { _eq: options.state }
  const data = await hasuraRequest(
    `query ManualPayments($where: pagos_manuales_bool_exp!, $offset: Int!, $limit: Int!) {
    pagos_manuales(where: $where, order_by: [{ creado_en: desc }, { id: desc }], offset: $offset, limit: $limit) { ${fields} }
  }`,
    { where, offset: admin ? options.offset || 0 : 0, limit: admin ? 51 : 100 }
  )
  return data.pagos_manuales.map(mapPayment)
}

function invoiceKey(invoice) {
  return JSON.stringify([invoice.empresa, invoice.serie || '', String(invoice.numero)])
}

async function existingManualPayment(session, fingerprint) {
  const data = await hasuraRequest(
    `query ExistingManualPayment($fingerprint: String!, $document: String!) {
    pagos_manuales(where: { solicitud_clave: { _eq: $fingerprint }, documento: { _eq: $document } }, limit: 1) { ${fields} }
  }`,
    { fingerprint, document: session.documento }
  )
  return mapPayment(data.pagos_manuales[0])
}

export async function createManualPayment(session, requested) {
  if (!Array.isArray(requested) || !requested.length || requested.length > 100)
    throw manualError('Selecciona entre 1 y 100 facturas.')
  const company = requested[0]?.empresa
  if (requested.some(invoice => invoice.empresa !== company))
    throw manualError('Cada pago manual debe contener facturas de una sola empresa.')
  const destination = manualDestination(company)
  const accounts = (session.accounts || []).filter(account => account.empresa === company)
  if (!accounts.length || !session.documento) throw manualError('La empresa no pertenece al cliente.', 403)
  const keys = new Set(requested.map(invoiceKey))
  const open = await getOpenInvoicesForAccounts(accounts)
  const invoices = open.filter(invoice => keys.has(invoiceKey(invoice)))
  if (invoices.length !== keys.size) throw manualError('Hay facturas sin saldo o que no pertenecen al cliente.')
  const total = invoices.reduce((sum, invoice) => sum + invoice.importeCentavos, 0)
  if (!Number.isSafeInteger(total) || total <= 0 || total > 2147483647)
    throw manualError('El monto seleccionado no es valido.')
  if (new Set(invoices.map(invoice => invoice.codCliente)).size !== 1)
    throw manualError('Selecciona facturas de una sola cuenta de la empresa.')
  const fingerprint = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        session.documento,
        company,
        invoices[0].codCliente,
        invoices.map(invoice => [invoiceKey(invoice), invoice.importeCentavos]).sort()
      ])
    )
    .digest('hex')
  // Reanudar la misma seleccion evita perder el soporte por un reintento del navegador.
  const existing = await existingManualPayment(session, fingerprint)
  if (existing) return existing
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  const summary = {
    fingerprint,
    companyName: destination.companyName,
    destination: { key: destination.key, qr: destination.qr },
    clientName: session.nombre || '',
    transactionNumber: '',
    proofs: [],
    invoices: invoices.map(invoice => ({
      empresa: company,
      serie: invoice.serie || '',
      numero: String(invoice.numero),
      importe_centavos: invoice.importeCentavos
    })),
    audit: [{ action: 'creado', at: now, actor: `cliente:${session.documento}` }]
  }
  let data
  try {
    data = await hasuraRequest(
      `mutation CreateManualPayment($object: pagos_manuales_insert_input!) {
    insert_pagos_manuales_one(object: $object) { ${fields} }
  }`,
      {
        object: {
          id,
          cod_cliente: invoices[0].codCliente,
          documento: session.documento,
          empresa: company,
          referencia: `BREB-${company}-${id.toUpperCase()}`,
          total_centavos: total,
          moneda: 'COP',
          estado: 'pendiente_comprobante',
          version: 1,
          solicitud_clave: fingerprint,
          resumen: JSON.stringify(summary),
          soportes: '[]',
          creado_en: now,
          actualizado_en: now
        }
      }
    )
  } catch (error) {
    const concurrent = await existingManualPayment(session, fingerprint)
    if (concurrent) return concurrent
    throw error
  }
  return mapPayment(data.insert_pagos_manuales_one)
}

export function validateManualProof(file) {
  if (!file || typeof file.base64 !== 'string' || file.base64.length > Math.ceil(MAX_PROOF_BYTES / 3) * 4) {
    throw manualError('Adjunta una imagen o PDF de hasta 3 MB.')
  }
  if (file.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64))
    throw manualError('Archivo no valido.')
  const buffer = Buffer.from(file.base64, 'base64')
  if (buffer.toString('base64') !== file.base64) throw manualError('Archivo no valido.')
  if (!buffer.length || buffer.length > MAX_PROOF_BYTES) throw manualError('El archivo supera el limite de 3 MB.')
  const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
  const pdf = buffer.subarray(0, 5).toString() === '%PDF-'
  const mime = png ? 'image/png' : jpeg ? 'image/jpeg' : pdf ? 'application/pdf' : null
  if (!mime || mime !== file.type) throw manualError('Solo se admiten archivos PNG, JPG o PDF con formato valido.')
  return {
    id: crypto.randomUUID(),
    base64: file.base64,
    type: mime,
    size: buffer.length,
    name: String(file.name || 'comprobante')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 100)
  }
}

async function updateManualPayment(payment, changes) {
  const data = await hasuraRequest(
    `mutation UpdateManualPayment(
    $id: uniqueidentifier!, $version: Int!, $changes: pagos_manuales_set_input!
  ) {
    update_pagos_manuales(where: { id: { _eq: $id }, version: { _eq: $version } }, _set: $changes) {
      affected_rows returning { ${fields} }
    }
  }`,
    {
      id: payment.id,
      version: payment.version,
      changes: {
        ...changes,
        version: payment.version + 1,
        actualizado_en: new Date().toISOString()
      }
    }
  )
  if (data.update_pagos_manuales.affected_rows !== 1)
    throw manualError('El pago cambio. Actualiza la pagina antes de continuar.', 409)
  return mapPayment(data.update_pagos_manuales.returning[0])
}

export async function uploadManualProof(id, session, input) {
  const { payment, proofs } = await getManualPayment(id, session, false, true)
  if (!['pendiente_comprobante', 'rechazado'].includes(payment.estado))
    throw manualError('Este pago ya esta en revision o fue aprobado.', 409)
  if (proofs.length >= MAX_PROOFS)
    throw manualError('Se alcanzo el limite de 3 comprobantes. Contacta al administrador.')
  const proof = validateManualProof(input.file)
  const transactionNumber = String(input.transactionNumber || '').trim()
  if (transactionNumber.length > 100) throw manualError('El numero de transaccion es demasiado largo.')
  const at = new Date().toISOString()
  const { base64, ...metadata } = proof
  const summary = {
    ...payment.summary,
    transactionNumber,
    proofs: [...payment.summary.proofs, { ...metadata, at }],
    audit: [
      ...payment.summary.audit,
      { action: 'comprobante_recibido', at, actor: `cliente:${session.documento}`, proofId: proof.id }
    ]
  }
  return updateManualPayment(payment, {
    estado: 'pendiente_revision',
    resumen: JSON.stringify(summary),
    soportes: JSON.stringify([...proofs, proof])
  })
}

export async function reviewManualPayment(id, session, input) {
  const payment = await getManualPayment(id, session, true)
  if (!['aprobar', 'rechazar'].includes(input.action)) throw manualError('Accion no valida.')
  if (payment.estado !== 'pendiente_revision' || payment.version !== input.version)
    throw manualError('El pago cambio o ya fue revisado.', 409)
  if (!payment.summary.proofs.length) throw manualError('No hay comprobante para revisar.')
  const note = String(input.note || '').trim()
  const bankReference = String(input.bankReference || '')
    .trim()
    .toUpperCase()
  if (note.length > 1000 || bankReference.length > 100)
    throw manualError('La observacion o referencia es demasiado larga.')
  if (input.action === 'rechazar' && !note) throw manualError('Indica el motivo del rechazo.')
  if (input.action === 'aprobar' && (input.bankConfirmed !== true || !bankReference))
    throw manualError('Confirma el ingreso en el banco e indica su referencia bancaria.')
  const at = new Date().toISOString()
  const summary = {
    ...payment.summary,
    reviewNote: note,
    audit: [
      ...payment.summary.audit,
      { action: input.action, at, actor: session.email || `admin:${session.codVendedor}`, note, bankReference }
    ]
  }
  if (input.action === 'aprobar') {
    // La distribucion y la aprobacion se guardan en una sola escritura con control de version.
    summary.applications = payment.summary.invoices.map(invoice => ({ ...invoice, confirmedAt: at }))
    summary.approvedAt = at
    summary.bankReference = bankReference
  }
  return updateManualPayment(payment, {
    estado: input.action === 'aprobar' ? 'aprobado' : 'rechazado',
    transaccion_banco: input.action === 'aprobar' ? bankReference : null,
    resumen: JSON.stringify(summary)
  })
}

export function manualPaymentResponse(payment) {
  const destination = manualDestination(payment.empresa)
  const storedDestination = payment.summary.destination
  const canAddQr = !storedDestination.qr && storedDestination.key === destination.key && destination.qr
  const visiblePayment = canAddQr
    ? { ...payment, summary: { ...payment.summary, destination: { ...storedDestination, qr: destination.qr } } }
    : payment
  return { payment: visiblePayment, whatsappUrl: manualWhatsAppUrl(payment, destination.phone) }
}
