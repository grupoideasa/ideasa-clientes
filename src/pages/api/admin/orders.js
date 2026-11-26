import { allowMethods, sendApiError } from '../../../lib/server/api'
import { getClientSession } from '../../../lib/server/session'
import { listOrders, reviewOrder } from '../../../lib/server/customer-orders'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!allowMethods(req, res, ['GET', 'PATCH'])) return
  const session = getClientSession(req)
  if (!session?.roles?.some(role => ['admin_clientes', 'vendedor_pedidos'].includes(role))) {
    res.status(401).json({ error: 'Inicia sesión con tu correo de vendedor.' })
    return
  }
  try {
    if (req.method === 'GET') {
      res.status(200).json({ orders: (await listOrders(session, { staff: true })).map(item => item.order) })
      return
    }
    res.status(200).json({ order: await reviewOrder(session, req.body || {}) })
  } catch (error) {
    sendApiError(res, error, 400)
  }
}
