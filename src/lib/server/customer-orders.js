import { hasuraRequest } from './hasura'
import { catalogProducts, orderContext, publicOrderContext } from './order-catalog'
import { hasPrice, orderTotals, stockWarning, validateOrderLines, validateOrderDelivery } from '../orders'
import { getEnv, portalUrl } from './env'
import { sendOrderEmail } from './mail'

const PREFIX = 'PORTAL_PEDIDOS_V1:'
const definitions = {
  pedido: {
    table: 'PEDIDOS',
    id: 'IDPEDIDO',
    date: 'FECHAPEDIDO',
    lines: 'PRODUCTOSPEDIDO',
    relation: 'PRODUCTOSPEDIDOs',
    lineId: 'IDPRODUCTOSPEDIDO',
    foreign: 'CODPEDIDO'
  },
  cotizacion: {
    table: 'COTIZACIONES',
    id: 'IDCOTIZACION',
    date: 'FECHACOTIZACION',
    lines: 'PRODUCTOSCOTIZACION',
    relation: 'PRODUCTOSCOTIZACIONs',
    lineId: 'IDPRODUCTOSCOTIZACION',
    foreign: 'CODCOTIZACION'
  }
}
const locks = globalThis.__ideasaOrderLocks || (globalThis.__ideasaOrderLocks = new Map())

async function locked(key, work) {
  const previous = locks.get(key) || Promise.resolve()
  const promise = previous.catch(() => {}).then(work)
  locks.set(key, promise)
  try {
    return await promise
  } finally {
    if (locks.get(key) === promise) locks.delete(key)
  }
}

export function orderMetadata(raw) {
  if (!String(raw || '').startsWith(PREFIX)) return null
  try {
    return JSON.parse(raw.slice(PREFIX.length))
  } catch {
    return null
  }
}

function encode(meta) {
  return PREFIX + JSON.stringify(meta)
}

function definition(kind) {
  if (!definitions[kind]) throw new Error('Tipo de solicitud no válido.')
  return definitions[kind]
}

function selection(d) {
  return `${d.id} CODCLIENTE EMPRESA CREADO_POR ${d.date} OBSERVACIONES
    ${d.relation} { ${d.lineId} CODARTICULO CANTIDAD PRECIOBRUTO OBSERVACION ARTICULO { DESCRIPCION REFPROVEEDOR CODBARRAS3 } }`
}

function mapOrder(row, kind) {
  const d = definition(kind)
  const meta = orderMetadata(row.OBSERVACIONES)
  if (!meta) return null
  const lines = (row[d.relation] || []).map(line => {
    const snapshot = (meta.snapshots || []).find(item => item.id === line.CODARTICULO) || {}
    return {
      id: line.CODARTICULO,
      lineId: line[d.lineId],
      quantity: line.CANTIDAD,
      price: hasPrice(line.PRECIOBRUTO) ? line.PRECIOBRUTO : null,
      name: line.ARTICULO?.DESCRIPCION || snapshot.name || 'Artículo',
      reference: line.ARTICULO?.REFPROVEEDOR || String(line.CODARTICULO),
      stock: snapshot.stock ?? null,
      note: line.OBSERVACION || ''
    }
  })

  return {
    id: row[d.id],
    kind,
    number: `${kind === 'pedido' ? 'PED' : 'COT'}-${row[d.id]}`,
    convertedOrderId: meta.convertedOrderId || null,
    empresa: row.EMPRESA,
    clientCode: row.CODCLIENTE,
    clientName: meta.clientName,
    date: row[d.date],
    state: meta.state,
    version: meta.version || 1,
    sellerName: meta.sellerName,
    address: meta.address,
    contactName: meta.contactName || '',
    contactPhone: meta.contactPhone || '',
    note: meta.note || '',
    sellerNote: meta.sellerNote || '',
    tariffName: meta.tariffName,
    includesTax: meta.includesTax,
    notification: meta.notification || 'pendiente',
    lines,
    subtotal: orderTotals(lines).subtotal,
    missingPrices: orderTotals(lines).missingPrices
  }
}

function accessWhere(session, staff) {
  if (staff) {
    if (session.roles?.includes('admin_clientes')) return {}
    if (session.roles?.includes('vendedor_pedidos') && Number.isInteger(session.codVendedor))
      return { CREADO_POR: { _eq: session.codVendedor } }
    throw new Error('No autorizado para revisar pedidos.')
  }
  if (!session.roles?.includes('cliente') || !session.accounts?.length)
    throw new Error('Ingresa con una cuenta de cliente.')
  return {
    _or: session.accounts.map(account => ({
      CODCLIENTE: { _eq: Number(account.codCliente) },
      EMPRESA: { _eq: account.empresa }
    }))
  }
}

export async function listOrders(session, { staff = false, requestId, id, kind } = {}) {
  const allowed = accessWhere(session, staff)
  const result = await Promise.all(
    (kind ? [kind] : Object.keys(definitions)).map(async type => {
      const d = definition(type)
      const conditions = [allowed, { OBSERVACIONES: { _like: `${PREFIX}%` } }]
      if (requestId) conditions.push({ OBSERVACIONES: { _like: `%"requestId":"${requestId}"%` } })
      if (id !== undefined) conditions.push({ [d.id]: { _eq: Number(id) } })
      const data = await hasuraRequest(
        `query PortalOrders($where: ${d.table}_bool_exp!) {
      ${d.table}(where: $where, order_by: {${d.id}: desc}, limit: 100) { ${selection(d)} }
    }`,
        { where: { _and: conditions } }
      )

      return data[d.table].map(row => ({ row, kind: type, order: mapOrder(row, type) })).filter(item => item.order)
    })
  )

  return result.flat().sort((a, b) => String(b.order.date).localeCompare(String(a.order.date)))
}

async function updateMetadata(kind, id, meta) {
  const d = definition(kind)
  for (let attempt = 0; attempt < 2; attempt++) {
    const data = await hasuraRequest(
      `query OrderNotificationHeader($id: Int!) {
      ${d.table}(where: {${d.id}: {_eq: $id}}, limit: 1) { OBSERVACIONES }
    }`,
      { id }
    )
    const previous = data[d.table][0]?.OBSERVACIONES
    const latest = orderMetadata(previous)
    if (!latest) throw new Error('No se encontró la cabecera de la solicitud.')
    const result = await hasuraRequest(
      `mutation OrderMetadata($id: Int!, $previous: String!, $set: ${d.table}_set_input!) {
      update_${d.table}(where: {${d.id}: {_eq: $id}, OBSERVACIONES: {_eq: $previous}}, _set: $set) { affected_rows }
    }`,
      { id, previous, set: { OBSERVACIONES: encode({ ...latest, notification: meta.notification }) } }
    )
    if (result[`update_${d.table}`].affected_rows === 1) return
  }
  throw new Error('El aviso no pudo registrarse por cambios simultáneos.')
}

async function notifySeller(kind, id, meta, lines) {
  if (meta.notification === 'enviado') return meta
  const recipient = meta.sellerEmail || getEnv('ORDERS_FALLBACK_EMAIL')
  let notification = 'sin_destinatario'
  if (recipient) {
    try {
      await sendOrderEmail({
        to: recipient,
        number: `${kind === 'pedido' ? 'PED' : 'COT'}-${id}`,
        kind,
        clientName: meta.clientName,
        empresa: meta.companyName,
        lines,
        includesTax: meta.includesTax,
        note: meta.note,
        address: meta.address,
        contactName: meta.contactName,
        contactPhone: meta.contactPhone,
        url: `${portalUrl()}/admin-clientes/pedidos?tipo=${kind}&id=${id}`
      })
      notification = 'enviado'
    } catch (error) {
      console.error('Order notification failed', { kind, id, message: error.message })
      notification = 'fallido'
    }
  }
  const updated = { ...meta, notification }
  // El pedido ya está guardado: un fallo al registrar el aviso nunca debe inducir otro envío del pedido.
  try {
    await updateMetadata(kind, id, updated)
  } catch (error) {
    console.error('Order notification status not saved', error.message)
  }
  return updated
}

export async function createOrder(session, body) {
  const requestId = String(body.requestId || '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
    throw new Error('Identificador de envío no válido.')
  validateOrderLines(body.lines)
  if (String(body.note || '').length > 2000 || String(body.address || '').length > 500)
    throw new Error('Revisa la longitud de las observaciones o la dirección.')

  return locked(`create:${session.documento}:${requestId}`, async () => {
    const context = await orderContext(session, String(body.empresa || ''))
    const existing = (await listOrders(session, { requestId }))[0]
    if (existing && existing.order.state !== 'guardando') return { order: existing.order, duplicate: true }
    const delivery = validateOrderDelivery({
      address: body.address || context.client.DIRECCION1,
      contactName: body.contactName || context.client.NOMBRECLIENTE || context.client.NOMBRECOMERCIAL,
      contactPhone: body.contactPhone || context.client.TELEFONO1
    })
    const products = await catalogProducts(context, { ids: body.lines.map(line => Number(line.id)) })
    const lines = body.lines.map(line => {
      const product = products.find(item => item.id === Number(line.id))
      if (!product) throw new Error('Uno de los artículos ya no está disponible en el catálogo.')
      return { ...product, quantity: Number(line.quantity) }
    })
    if (
      lines.some(line => Number(line.price) !== Number(body.lines.find(item => Number(item.id) === line.id)?.price))
    ) {
      return { reviewRequired: true, lines, context: publicOrderContext(context) }
    }
    const kind = orderTotals(lines).kind
    if (existing && existing.kind !== kind)
      throw new Error('La solicitud incompleta requiere revisión del equipo comercial. No vuelvas a enviarla.')
    const d = definition(kind)
    let meta = existing
      ? orderMetadata(existing.row.OBSERVACIONES)
      : {
          requestId,
          state: 'guardando',
          version: 1,
          clientName: context.client.NOMBRECLIENTE || context.client.NOMBRECOMERCIAL,
          companyName: context.companyName,
          sellerName: context.seller?.NOMVENDEDOR || 'Equipo comercial',
          sellerEmail: context.seller?.EMAIL || '',
          tariffName: context.tariffName,
          tariffId: context.tariffId,
          includesTax: context.includesTax,
          ...delivery,
          note: String(body.note || '').trim(),
          notification: 'pendiente',
          snapshots: lines.map(line => ({ id: line.id, stock: line.stock }))
        }
    let id = existing?.order.id
    if (!id) {
      const inserted = await hasuraRequest(
        `mutation CreatePortalOrder($object: ${d.table}_insert_input!) {
        insert_${d.table}_one(object: $object) { ${d.id} }
      }`,
        {
          object: {
            CODCLIENTE: Number(context.client.CODCLIENTE),
            EMPRESA: context.empresa,
            CREADO_POR: context.seller?.CODVENDEDOR || null,
            [d.date]: new Date().toISOString(),
            OBSERVACIONES: encode(meta)
          }
        }
      )
      id = inserted[`insert_${d.table}_one`][d.id]
    }
    if (existing?.order.lines.length) {
      throw new Error(
        `La solicitud ${existing.order.number} está incompleta. Contacta al equipo comercial antes de volver a enviarla.`
      )
    }
    const objects = lines.map(line => ({
      [d.foreign]: id,
      CODARTICULO: line.id,
      CANTIDAD: line.quantity,
      PRECIOBRUTO: line.price,
      DESCUENTO: 0,
      AUMENTO: 0,
      OBSERVACION: [!hasPrice(line.price) ? 'Precio por confirmar.' : '', stockWarning(line)].filter(Boolean).join(' ')
    }))
    meta = { ...meta, state: 'recibido' }
    await hasuraRequest(
      `mutation SavePortalOrderLines($objects: [${d.lines}_insert_input!]!, $id: Int!, $set: ${d.table}_set_input!) {
      insert_${d.lines}(objects: $objects) { affected_rows }
      update_${d.table}(where: {${d.id}: {_eq: $id}}, _set: $set) { affected_rows }
    }`,
      { objects, id, set: { OBSERVACIONES: encode(meta) } }
    )
    await notifySeller(kind, id, meta, lines)
    const saved = (await listOrders(session, { kind, id }))[0]
    return { order: saved.order }
  })
}

export async function reviewOrder(session, body) {
  const kind = String(body.kind)
  const d = definition(kind)
  if (!Number.isInteger(Number(body.id))) throw new Error('Solicitud no válida.')
  return locked(`entity:${kind}:${body.id}`, async () => {
    const item = (await listOrders(session, { staff: true, kind, id: body.id }))[0]
    if (!item) throw new Error('No tienes acceso a esta solicitud.')
    const meta = orderMetadata(item.row.OBSERVACIONES)
    if (body.action === 'retry_email') {
      if (meta.state === 'guardando') throw new Error('La solicitud aún no se ha guardado completamente.')
      await notifySeller(kind, item.order.id, meta, item.order.lines)
      return (await listOrders(session, { staff: true, kind, id: body.id }))[0].order
    }
    if (['guardando', 'confirmado', 'cancelado'].includes(meta.state))
      throw new Error('Esta solicitud ya no admite cambios.')
    if (Number(body.version) !== item.order.version) throw new Error('La solicitud cambió. Recarga antes de guardar.')
    const states =
      kind === 'cotizacion' ? ['en_revision', 'cotizada', 'cancelado'] : ['en_revision', 'confirmado', 'cancelado']
    if (!states.includes(body.state)) throw new Error('Estado no válido.')
    validateOrderLines(body.lines)
    if (
      body.lines.length !== item.order.lines.length ||
      body.lines.some(line => !item.order.lines.some(saved => saved.id === Number(line.id)))
    ) {
      throw new Error('No puedes cambiar los artículos de esta solicitud; ajusta cantidades y precios.')
    }
    const lines = body.lines.map(line => {
      const price = line.price === null || line.price === '' ? null : Number(line.price)
      if (price !== null && (!Number.isFinite(price) || price <= 0 || price > 1000000000))
        throw new Error('Precio no válido.')
      return { ...item.order.lines.find(saved => saved.id === Number(line.id)), price, quantity: Number(line.quantity) }
    })
    if (['cotizada', 'confirmado'].includes(body.state) && orderTotals(lines).missingPrices)
      throw new Error('Completa todos los precios antes de confirmar o terminar la cotización.')
    if (String(body.sellerNote || '').length > 2000) throw new Error('La observación es demasiado larga.')
    const updates = lines.map(line => ({
      where: {
        [d.lineId]: { _eq: line.lineId },
        [d.foreign]: { _eq: item.order.id },
        [kind === 'pedido' ? 'PEDIDO' : 'COTIZACIONE']: { OBSERVACIONES: { _eq: item.row.OBSERVACIONES } }
      },
      _set: {
        CANTIDAD: line.quantity,
        PRECIOBRUTO: line.price,
        OBSERVACION: [!hasPrice(line.price) ? 'Precio por confirmar.' : '', stockWarning(line)]
          .filter(Boolean)
          .join(' ')
      }
    }))
    // SQL Server expone update_<tabla>, no update_many: campos independientes en una sola mutación.
    const fields = updates
      .map((_, index) => `line${index}: update_${d.lines}(where: $where${index}, _set: $set${index}) { affected_rows }`)
      .join('\n')
    const declarations = updates
      .map((_, index) => `$where${index}: ${d.lines}_bool_exp!, $set${index}: ${d.lines}_set_input!`)
      .join(', ')
    const variables = Object.fromEntries(
      updates.flatMap((update, index) => [
        [`where${index}`, update.where],
        [`set${index}`, update._set]
      ])
    )
    const next = {
      ...meta,
      state: body.state,
      version: item.order.version + 1,
      sellerNote: String(body.sellerNote || '').trim()
    }
    const updated = await hasuraRequest(
      `mutation ReviewPortalOrder(${declarations}, $id: Int!, $previous: String!, $header: ${d.table}_set_input!) {
      ${fields}
      update_${d.table}(where: {${d.id}: {_eq: $id}, OBSERVACIONES: {_eq: $previous}}, _set: $header) { affected_rows }
    }`,
      { ...variables, id: item.order.id, previous: item.row.OBSERVACIONES, header: { OBSERVACIONES: encode(next) } }
    )
    if (
      updated[`update_${d.table}`].affected_rows !== 1 ||
      updates.some((_, index) => updated[`line${index}`].affected_rows !== 1)
    ) {
      throw new Error('Otro usuario modificó esta solicitud. Recarga para ver su última versión.')
    }
    return (await listOrders(session, { staff: true, kind, id: body.id }))[0].order
  })
}

export async function acceptQuotation(session, body) {
  return locked(`entity:cotizacion:${body.id}`, async () => {
    const item = (await listOrders(session, { kind: 'cotizacion', id: body.id }))[0]
    if (!item) throw new Error('No tienes acceso a esta cotización.')
    const meta = orderMetadata(item.row.OBSERVACIONES)
    const requestId = `quote-accepted-${item.order.id}`
    if (!meta.convertedOrderId && (item.order.state !== 'cotizada' || Number(body.version) !== item.order.version)) {
      throw new Error('La cotización cambió o aún no está lista. Actualiza el historial antes de aceptarla.')
    }
    if (orderTotals(item.order.lines).missingPrices) throw new Error('La cotización aún tiene precios pendientes.')
    const context = await orderContext(session, item.order.empresa)
    const existing = (await listOrders(session, { kind: 'pedido', requestId }))[0]
    if (existing?.order.state !== 'guardando' && existing) return existing.order
    const acceptedMeta = {
      ...meta,
      requestId,
      state: 'guardando',
      version: 1,
      sourceQuotationId: item.order.id,
      notification: 'pendiente',
      sellerEmail: context.seller?.EMAIL || meta.sellerEmail
    }
    let id = existing?.order.id
    if (!id) {
      const data = await hasuraRequest(
        `mutation AcceptPortalQuotation($object: PEDIDOS_insert_input!) {
        insert_PEDIDOS_one(object: $object) { IDPEDIDO }
      }`,
        {
          object: {
            CODCLIENTE: item.order.clientCode,
            EMPRESA: item.order.empresa,
            CREADO_POR: item.row.CREADO_POR,
            FECHAPEDIDO: new Date().toISOString(),
            OBSERVACIONES: encode(acceptedMeta)
          }
        }
      )
      id = data.insert_PEDIDOS_one.IDPEDIDO
    }
    if (existing?.order.lines.length)
      throw new Error('El pedido derivado requiere revisión técnica. No vuelvas a enviarlo.')
    const objects = item.order.lines.map(line => ({
      CODPEDIDO: id,
      CODARTICULO: line.id,
      CANTIDAD: line.quantity,
      PRECIOBRUTO: line.price,
      DESCUENTO: 0,
      AUMENTO: 0,
      OBSERVACION: line.note
    }))
    await hasuraRequest(
      `mutation CompleteAcceptedQuotation($objects: [PRODUCTOSPEDIDO_insert_input!]!, $id: Int!, $header: PEDIDOS_set_input!, $quoteId: Int!, $quote: COTIZACIONES_set_input!) {
      insert_PRODUCTOSPEDIDO(objects: $objects) { affected_rows }
      update_PEDIDOS(where: {IDPEDIDO: {_eq: $id}}, _set: $header) { affected_rows }
      update_COTIZACIONES(where: {IDCOTIZACION: {_eq: $quoteId}}, _set: $quote) { affected_rows }
    }`,
      {
        objects,
        id,
        header: { OBSERVACIONES: encode({ ...acceptedMeta, state: 'recibido' }) },
        quoteId: item.order.id,
        quote: {
          OBSERVACIONES: encode({ ...meta, state: 'confirmado', convertedOrderId: id, version: item.order.version + 1 })
        }
      }
    )
    await notifySeller('pedido', id, { ...acceptedMeta, state: 'recibido' }, item.order.lines)
    return (await listOrders(session, { kind: 'pedido', id }))[0].order
  })
}
