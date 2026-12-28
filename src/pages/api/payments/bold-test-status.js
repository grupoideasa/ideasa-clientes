import { allowMethods, requireClientSession, sendApiError } from '../../../lib/server/api'
import {
  getPaymentOrderForClient,
  getPaymentOrderCompanyForWompi,
  recordGatewayEvent
} from '../../../lib/server/payments'
import { queryBoldTest } from '../../../lib/server/bold'

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['POST'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const order = await getPaymentOrderForClient({
      id: req.body?.orderId,
      codCliente: session.codCliente,
      codClientes: session.accounts?.map(account => account.codCliente)
    })
    if (!order || order.proveedor_preferido !== 'bold_test')
      return res.status(404).json({ error: 'Prueba no encontrada.' })
    const company = await getPaymentOrderCompanyForWompi(order.id, order.total_centavos)
    const payment = await queryBoldTest(order, company)
    await recordGatewayEvent({
      provider: 'bold_test',
      eventId: `${order.referencia}:${payment.transaction_id || 'none'}:${payment.payment_status}`,
      headers: {},
      payload: payment,
      valid: true
    })
    return res
      .status(200)
      .json({
        status: payment.payment_status,
        message:
          payment.payment_status === 'APPROVED'
            ? 'Pago de prueba aprobado en Bold. No se aplica a cartera real.'
            : `Estado de prueba: ${payment.payment_status}. Bold puede tardar hasta 10 minutos en reflejarlo.`
      })
  } catch (error) {
    sendApiError(res, error, error.status || 500)
  }
}
