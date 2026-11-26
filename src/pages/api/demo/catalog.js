import { allowMethods, sendApiError } from '../../../lib/server/api'
import { catalogProducts } from '../../../lib/server/order-catalog'
import { hasuraRequest } from '../../../lib/server/hasura'
import { companyName } from '../../../lib/server/client-data'

// Vista local con precios públicos. No consulta cuentas de clientes ni permite escrituras.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (process.env.NODE_ENV === 'production') {
    res.status(404).json({ error: 'No disponible.' })
    return
  }
  if (!allowMethods(req, res, ['GET'])) return
  try {
    const empresa = String(req.query.empresa || '002')
    if (!['002', '003'].includes(empresa)) throw new Error('Empresa no válida.')
    const data = await hasuraRequest(
      'query PublicDemoTariff { TARIFAS(where: {IDTARIFAV: {_eq: 1}}, limit: 1) { CONIVA } }'
    )
    const context = {
      empresa,
      companyName: companyName(empresa),
      tariffId: 1,
      tariffName: 'Público',
      includesTax: ['T', 'S', '1'].includes(String(data.TARIFAS[0]?.CONIVA).toUpperCase()),
      sellerName: 'Equipo comercial · Demostración',
      address: ''
    }
    const result = await catalogProducts(context, {
      search: req.query.q,
      field: String(req.query.field || 'all'),
      limit: req.query.limit,
      includeTotal: true
    })
    res.status(200).json({ context, ...result })
  } catch (error) {
    sendApiError(res, error, 400)
  }
}
