import { allowMethods, requireClientSession, sendApiError } from '../../../lib/server/api'
import { acceptQuotation, createOrder, listOrders } from '../../../lib/server/customer-orders'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  try {
    if (req.method === 'GET') {
      const orders = (await listOrders(session)).map(item => item.order).filter(order => order.state !== 'guardando')
      res.status(200).json({ orders })
      return
    }
    if (req.body?.action === 'accept_quotation') {
      res.status(200).json({ order: await acceptQuotation(session, req.body) })
      return
    }
    res.status(200).json(await createOrder(session, req.body || {}))
  } catch (error) {
    sendApiError(res, error, 400)
  }
}
