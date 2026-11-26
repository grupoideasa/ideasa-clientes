import { allowMethods, requireClientSession } from '../../../../lib/server/api'
import { getManualPayment, manualPaymentResponse, uploadManualProof } from '../../../../lib/server/manual-payments'

export const config = { api: { bodyParser: { sizeLimit: '5mb' } } }

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const payment =
      req.method === 'GET'
        ? await getManualPayment(req.query.id, session)
        : await uploadManualProof(req.query.id, session, req.body || {})
    return res.status(200).json(manualPaymentResponse(payment))
  } catch (error) {
    console.error('Manual payment detail failed', { status: error.status || 500 })
    return res
      .status(error.status || 503)
      .json({
        error: error.status
          ? error.message
          : 'No se pudo consultar o guardar el comprobante. Conserva el archivo e intenta de nuevo.'
      })
  }
}
