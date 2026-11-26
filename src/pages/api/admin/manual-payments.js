import { allowMethods, requireAdminSession } from '../../../lib/server/api'
import { MANUAL_STATES } from '../../../lib/manual-payments'
import { listManualPayments, reviewManualPayment } from '../../../lib/server/manual-payments'

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const session = requireAdminSession(req, res)
  if (!session) return
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    if (req.method === 'GET') {
      const page = Number(req.query.page || 0)
      const state = String(req.query.state || '')
      if (!Number.isSafeInteger(page) || page < 0 || page > 100000 || (state && !Object.hasOwn(MANUAL_STATES, state))) {
        return res.status(400).json({ error: 'Filtro no valido.' })
      }
      const payments = await listManualPayments(session, true, { state, offset: page * 50 })
      return res.status(200).json({ payments: payments.slice(0, 50), hasMore: payments.length > 50 })
    }
    const payment = await reviewManualPayment(req.body?.id, session, req.body || {})
    return res.status(200).json({ payment })
  } catch (error) {
    console.error('Manual payment review failed', { status: error.status || 500 })
    return res.status(error.status || 409).json({
      error: error.status
        ? error.message
        : 'No se pudo registrar la revision. Actualiza la lista y verifica si la referencia bancaria ya fue aprobada.'
    })
  }
}
