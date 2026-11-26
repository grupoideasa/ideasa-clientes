export const MANUAL_STATES = {
  pendiente_comprobante: 'Pendiente de comprobante',
  pendiente_revision: 'Pendiente de validacion',
  rechazado: 'Comprobante rechazado',
  aprobado: 'Pago aprobado'
}

export const MAX_PROOF_BYTES = 3 * 1024 * 1024
export const MAX_PROOFS = 3

export function manualAmount(cents) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(Number(cents) / 100)
}

export function manualDate(value, withTime = false) {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {})
  }).format(new Date(value))
}

export function manualWhatsAppUrl(payment, phone) {
  const text = `Soporte de pago Bre-B\nReferencia: ${payment.referencia}\nEmpresa: ${payment.empresa} - ${
    payment.summary.companyName
  }\nTotal: COP ${(payment.total_centavos / 100).toFixed(2)}\nTransaccion: ${
    payment.summary.transactionNumber || 'No indicada'
  }\nAdjunto el comprobante para validacion manual.`
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}
