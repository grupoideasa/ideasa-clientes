import { allowMethods, requireClientSession, sendApiError } from '../../../lib/server/api'
import { catalogProducts, orderContext, publicOrderContext } from '../../../lib/server/order-catalog'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (!allowMethods(req, res, ['GET'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  try {
    const context = await orderContext(session, String(req.query.empresa || ''))
    const result = await catalogProducts(context, {
      search: req.query.q,
      field: String(req.query.field || 'all'),
      limit: req.query.limit,
      includeTotal: true
    })
    res.status(200).json({ context: publicOrderContext(context), ...result })
  } catch (error) {
    sendApiError(res, error, 400)
  }
}
