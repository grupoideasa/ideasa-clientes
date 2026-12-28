import crypto from 'crypto'
import { getEnv, portalUrl } from './env'

export function boldTestKeys(company) {
  if (!['002', '003'].includes(company)) throw new Error('Empresa no habilitada para Bold.')
  const apiKey = getEnv(`BOLD_PUBLIC_KEY_TEST_${company}`)
  const secret = getEnv(`BOLD_INTEGRITY_SECRET_TEST_${company}`)
  if (!apiKey || !secret)
    throw Object.assign(new Error(`Faltan las llaves de pruebas de Boton de pagos Bold para ${company}.`), {
      status: 503
    })
  return { apiKey, secret }
}

export function boldTestCheckout(order, company) {
  const { apiKey, secret } = boldTestKeys(company)
  if (order.proveedor_preferido !== 'bold_test' || order.moneda !== 'COP')
    throw new Error('Orden no valida para Bold de pruebas.')
  const amount = (Number(order.total_centavos) / 100).toFixed(2).replace(/\.00$/, '')
  const redirectionUrl = `${portalUrl()}/clientes/pagos/resultado?provider=bold_test&orderId=${encodeURIComponent(
    order.id
  )}`
  return {
    orderId: order.referencia,
    amount,
    currency: 'COP',
    apiKey,
    integritySignature: crypto.createHash('sha256').update(`${order.referencia}${amount}COP${secret}`).digest('hex'),
    description: `PRUEBA - Facturas empresa ${company}`,
    redirectionUrl
  }
}

export async function queryBoldTest(order, company) {
  const { apiKey } = boldTestKeys(company)
  const response = await fetch(
    `https://payments.api.bold.co/v2/payment-voucher/${encodeURIComponent(order.referencia)}`,
    {
      headers: { Authorization: `x-api-key ${apiKey}` },
      signal: AbortSignal.timeout(15000)
    }
  )
  if (!response.ok)
    throw Object.assign(new Error('No se pudo consultar la prueba en Bold. Intenta de nuevo mas tarde.'), {
      status: 502
    })
  const payment = await response.json()
  if (
    payment.reference_id !== order.referencia ||
    Math.round(Number(payment.total) * 100) !== Number(order.total_centavos)
  )
    throw new Error('La respuesta de Bold no coincide con la orden.')
  return payment
}
