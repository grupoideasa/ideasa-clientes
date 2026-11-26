import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'

import ManualPaymentDetails from '../../../../components/ManualPaymentDetails'
import Notice from '../../../../components/Notice'
import PageHeader from '../../../../components/PageHeader'
import PortalLayout from '../../../../components/PortalLayout'
import { withClientSession } from '../../../../components/ProtectedPage'
import { apiFetch } from '../../../../lib/client/api'
import { MAX_PROOF_BYTES, MAX_PROOFS } from '../../../../lib/manual-payments'

export const getServerSideProps = withClientSession()

export default function ManualPaymentPage({ session }) {
  const router = useRouter()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [file, setFile] = useState(null)
  const [transaction, setTransaction] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const id = router.query.id

  useEffect(() => {
    if (!id) return
    let active = true
    apiFetch(`/api/client/manual-payments/${id}`)
      .then(payload => {
        if (active) {
          setData(payload)
          setTransaction(payload.payment.summary.transactionNumber)
        }
      })
      .catch(err => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id])

  async function upload(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    if (!file || file.size > MAX_PROOF_BYTES) {
      setError('Selecciona un PNG, JPG o PDF de hasta 3 MB.')
      return
    }
    setBusy(true)
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'))
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.readAsDataURL(file)
      })
      const payload = await apiFetch(`/api/client/manual-payments/${id}`, {
        method: 'POST',
        body: JSON.stringify({ transactionNumber: transaction, file: { name: file.name, type: file.type, base64 } })
      })
      setData(payload)
      setFile(null)
      setMessage('Comprobante guardado. El administrador validara el ingreso antes de aprobar el pago.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(data.payment.summary.destination.key)
      setMessage('Llave copiada.')
    } catch {
      setError('No se pudo copiar. La llave esta visible para seleccionarla.')
    }
  }

  const payment = data?.payment
  const canUpload = payment && ['pendiente_comprobante', 'rechazado'].includes(payment.estado)
  const destination = payment?.summary.destination

  return (
    <PortalLayout title='Pago por Bre-B / QR' session={session}>
      <PageHeader
        eyebrow='Pago manual'
        title='Pago por Bre-B / QR'
        actions={
          <Link className='ghost-button' href='/clientes/pagos'>
            Mis pagos
          </Link>
        }
      />
      <Notice type='error'>{error}</Notice>
      <Notice>{message}</Notice>
      {loading ? <p role='status'>Consultando pago...</p> : null}
      {!loading && !payment ? (
        <button className='ghost-button' type='button' onClick={() => router.reload()}>
          Reintentar
        </button>
      ) : null}
      {payment ? (
        <>
          <ManualPaymentDetails payment={payment} />
          {payment.estado !== 'aprobado' ? (
            <section className='manual-destination manual-section'>
              <div>
                <h2>Destino de la transferencia</h2>
                <p>{payment.summary.companyName}</p>
                <label htmlFor='breb-key'>Llave Bre-B</label>
                <div className='manual-key-row'>
                  <input id='breb-key' readOnly value={destination.key} />
                  <button className='ghost-button' type='button' onClick={copyKey}>
                    Copiar llave
                  </button>
                </div>
                <p className='muted'>
                  Verifica el beneficiario en tu banco antes de confirmar. No hagas otra transferencia si ya pagaste.
                </p>
              </div>
              {destination.qr ? (
                <div className='manual-qr'>
                  {/* QR oficial del banco, sin reinterpretar la llave ni alterar su contenido. */}
                  <a href={destination.qr} target='_blank' rel='noopener noreferrer' aria-label='Ver QR original'>
                    <img
                      src={destination.qr}
                      alt={`QR bancario de ${payment.summary.companyName}`}
                      width='320'
                      height='540'
                    />
                  </a>
                  <a className='ghost-button' href={destination.qr} target='_blank' rel='noopener noreferrer'>
                    Ver QR original
                  </a>
                  <a className='ghost-button' href={destination.qr} download>
                    Descargar QR
                  </a>
                </div>
              ) : (
                <p className='muted'>QR oficial pendiente. Pago disponible mediante la llave Bre-B.</p>
              )}
            </section>
          ) : (
            <Notice>Pago aprobado por el administrador.</Notice>
          )}
          {canUpload && payment.summary.proofs.length < MAX_PROOFS ? (
            <form className='manual-section manual-form' onSubmit={upload}>
              <h2>Ya realice el pago</h2>
              <label htmlFor='payment-proof'>Comprobante (PNG, JPG o PDF, maximo 3 MB)</label>
              <input
                id='payment-proof'
                type='file'
                accept='image/png,image/jpeg,application/pdf'
                required
                disabled={busy}
                onChange={event => setFile(event.target.files[0] || null)}
              />
              <label htmlFor='transaction-number'>Numero de transaccion (opcional)</label>
              <input
                id='transaction-number'
                value={transaction}
                maxLength={100}
                onChange={event => setTransaction(event.target.value)}
                disabled={busy}
              />
              <button className='primary-button' type='submit' disabled={busy || !file}>
                {busy ? 'Guardando comprobante...' : 'Enviar a validacion'}
              </button>
            </form>
          ) : null}
          {canUpload && payment.summary.proofs.length >= MAX_PROOFS ? (
            <Notice>Limite de comprobantes alcanzado. Contacta al administrador por WhatsApp.</Notice>
          ) : null}
          <section className='manual-section'>
            <a className='ghost-button' href={data.whatsappUrl} target='_blank' rel='noopener noreferrer'>
              Enviar soporte por WhatsApp
            </a>
            <p className='muted'>
              Adjunta la captura manualmente en WhatsApp. Abrir el chat no envia el archivo ni confirma el pago.
            </p>
          </section>
        </>
      ) : null}
    </PortalLayout>
  )
}
