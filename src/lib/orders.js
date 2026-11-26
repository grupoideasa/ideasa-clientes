export const ORDER_STATES = {
  recibido: 'Recibido',
  en_revision: 'En revisión',
  cotizada: 'Cotización lista',
  confirmado: 'Confirmado',
  cancelado: 'Cancelado'
}

export function hasPrice(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) > 0
}

export function orderTotals(lines) {
  const missingPrices = lines.filter(line => !hasPrice(line.price)).length
  const subtotal =
    lines.reduce(
      (sum, line) => sum + (hasPrice(line.price) ? Math.round(Number(line.price) * 100) * Number(line.quantity) : 0),
      0
    ) / 100

  return { subtotal, missingPrices, kind: missingPrices ? 'cotizacion' : 'pedido' }
}

export function stockWarning(line) {
  if (line.stock === null || line.stock === undefined) return 'Disponibilidad por confirmar con tu vendedor.'
  if (Number(line.quantity) <= Number(line.stock)) return ''
  if (Number(line.stock) <= 0) return 'Sin existencias. Puedes solicitarlo para gestión con el proveedor.'

  return `Hay ${line.stock} disponibles; ${Math.max(
    0,
    Number(line.quantity) - Number(line.stock)
  )} unidades requieren gestión con el proveedor.`
}

export function validateOrderLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) throw new Error('Agrega entre 1 y 100 artículos.')
  const seen = new Set()

  for (const line of lines) {
    if (!Number.isInteger(Number(line.id)) || Number(line.id) <= 0) throw new Error('Artículo no válido.')
    if (seen.has(Number(line.id))) throw new Error('El artículo está repetido. Unifica su cantidad.')
    if (!Number.isInteger(Number(line.quantity)) || Number(line.quantity) < 1 || Number(line.quantity) > 100000) {
      throw new Error('Las cantidades deben ser unidades enteras entre 1 y 100.000.')
    }
    seen.add(Number(line.id))
  }
}

export function validateOrderDelivery({ address, contactName, contactPhone }) {
  const delivery = {
    address: String(address || '').trim(),
    contactName: String(contactName || '').trim(),
    contactPhone: String(contactPhone || '').trim()
  }
  if (delivery.address.length < 5 || delivery.address.length > 500)
    throw new Error('Indica la dirección y ciudad de entrega, o el punto donde deseas recoger.')
  if (delivery.contactName.length < 2 || delivery.contactName.length > 120)
    throw new Error('Indica el nombre de la persona de contacto (entre 2 y 120 caracteres).')
  const digits = delivery.contactPhone.replace(/\D/g, '')
  if (
    !/^[+\d() .-]+$/.test(delivery.contactPhone) ||
    digits.length < 7 ||
    digits.length > 15 ||
    delivery.contactPhone.length > 30
  )
    throw new Error('Indica un teléfono de contacto válido, con entre 7 y 15 dígitos.')
  return delivery
}
