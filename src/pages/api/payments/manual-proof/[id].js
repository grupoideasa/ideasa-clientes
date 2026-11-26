import { allowMethods, requireClientSession } from '../../../../lib/server/api'
import { getManualPayment } from '../../../../lib/server/manual-payments'

export default async function handler(req, res) {
  if (!allowMethods(req, res, ['GET'])) return
  const session = requireClientSession(req, res)
  if (!session) return
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  try {
    const { proofs } = await getManualPayment(req.query.id, session, session.roles?.includes('admin_clientes'), true)
    const proof = proofs.find(item => item.id === req.query.proof)
    if (!proof) return res.status(404).json({ error: 'Comprobante no encontrado.' })
    res.setHeader('Content-Type', proof.type)
    res.setHeader('Content-Disposition', `attachment; filename="${proof.name}"`)
    return res.status(200).send(Buffer.from(proof.base64, 'base64'))
  } catch (error) {
    return res
      .status(error.status || 503)
      .json({ error: error.status ? error.message : 'No se pudo descargar el comprobante.' })
  }
}
