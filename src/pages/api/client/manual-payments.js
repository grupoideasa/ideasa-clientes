import { allowMethods, requireClientSession } from '../../../lib/server/api'
import { createManualPayment, listManualPayments } from '../../../lib/server/manual-payments'

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    if (req.method === 'GET') return res.status(200).json({ payments: await listManualPayments(session) })
    const payment = await createManualPayment(session, req.body?.invoices)
    return res.status(201).json({ payment })
  } catch (error) {
    console.error('Manual payment request failed', { status: error.status || 500 })
    return res
      .status(error.status || 503)
      .json({
        error: error.status
          ? error.message
          : 'No se pudo guardar el pago manual. Intenta de nuevo; no realices otra transferencia.'
      })
  }
}
