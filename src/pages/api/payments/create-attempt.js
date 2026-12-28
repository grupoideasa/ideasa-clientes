import { allowMethods, requireClientSession, sendApiError } from '../../../lib/server/api'
import { boldTestCheckout } from '../../../lib/server/bold'
import {
  createWompiCheckoutUrl,
  getPaymentOrderCompanyForWompi,
  getPaymentOrderForClient,
  insertPaymentAttempt
} from '../../../lib/server/payments'

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['POST'])) return

  const session = requireClientSession(req, res)

  if (!session) return

  try {
    const provider = req.body?.provider ?? 'wompi'

    if (!['wompi', 'bold'].includes(provider)) {
      res.status(400).json({ error: 'Metodo no disponible. Usa Wompi o el flujo de pago manual Bre-B.' })
      return
    }
    const accountCodClientes = Array.isArray(session.accounts)
      ? [...new Set(session.accounts.map(account => account.codCliente).filter(Boolean))]
      : []
    const codClientes = accountCodClientes.length > 0 ? accountCodClientes : [session.codCliente].filter(Boolean)
    const order = await getPaymentOrderForClient({
      id: req.body?.orderId,
      codCliente: session.codCliente,
      codClientes
    })

    if (!order) {
      res.status(404).json({ error: 'Orden de pago no encontrada.' })

      return
    }

    if (order.proveedor_preferido !== (provider === 'bold' ? 'bold_test' : 'wompi')) {
      res
        .status(409)
        .json({ error: 'Esta orden pertenece a un metodo retirado. Crea un nuevo pago desde tus facturas.' })
      return
    }

    const wompiCompanyCode = await getPaymentOrderCompanyForWompi(order.id, order.total_centavos)
    if (provider === 'bold') {
      const config = boldTestCheckout(order, wompiCompanyCode)
      const attempt = await insertPaymentAttempt({
        order,
        provider: 'bold_test',
        checkoutUrl: config.redirectionUrl,
        providerPayload: {
          company: wompiCompanyCode,
          environment: 'test',
          reference: order.referencia,
          amount: config.amount
        }
      })
      res.status(201).json({ boldConfig: config, attempt })
      return
    }
    const checkout = createWompiCheckoutUrl({
      reference: order.referencia,
      amountInCents: order.total_centavos,
      currency: order.moneda,
      customer: session,
      companyCode: wompiCompanyCode
    })

    const attempt = await insertPaymentAttempt({
      order,
      provider,
      checkoutUrl: checkout.checkoutUrl,
      providerPayload: checkout.providerPayload
    })

    res.status(201).json({ checkoutUrl: checkout.checkoutUrl, attempt })
  } catch (error) {
    sendApiError(res, error, error.status || 500)
  }
}
