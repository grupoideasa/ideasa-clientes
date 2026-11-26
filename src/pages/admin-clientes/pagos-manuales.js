import { useCallback, useEffect, useState } from 'react'

import AdminLayout from '../../components/AdminLayout'
import ManualPaymentDetails from '../../components/ManualPaymentDetails'
import Notice from '../../components/Notice'
import { withAdminSession } from '../../components/ProtectedPage'
import { apiFetch } from '../../lib/client/api'
import { MANUAL_STATES, manualAmount, manualDate } from '../../lib/manual-payments'

export const getServerSideProps = withAdminSession()

export default function AdminManualPayments({ session }) {
  const [payments, setPayments] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [filter, setFilter] = useState('pendiente_revision')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const selected = payments.find(payment => payment.id === selectedId)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const payload = await apiFetch(`/api/admin/manual-payments?state=${filter}&page=${page}`)
      setPayments(payload.payments)
      setHasMore(Boolean(payload.hasMore))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [filter, page])
  useEffect(() => {
    refresh()
  }, [refresh])

  function select(payment) {
    setSelectedId(payment.id)
    setNote('')
    setReference('')
    setConfirmed(false)
    setMessage('')
  }

  async function review(action) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { payment } = await apiFetch('/api/admin/manual-payments', {
        method: 'POST',
        body: JSON.stringify({
          id: selected.id,
          version: selected.version,
          action,
          bankConfirmed: confirmed,
          bankReference: reference,
          note
        })
      })
      setPayments(current => current.map(item => (item.id === payment.id ? payment : item)))
      setMessage(
        action === 'aprobar'
          ? 'Pago aprobado y distribucion por facturas registrada.'
          : 'Comprobante rechazado. El cliente podra adjuntar uno nuevo.'
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AdminLayout title='Pagos manuales' session={session}>
      <Notice type='error'>{error}</Notice>
      <Notice>{message}</Notice>
      <div className='manual-toolbar'>
        <label htmlFor='manual-filter'>Estado</label>
        <select
          id='manual-filter'
          value={filter}
          disabled={busy}
          onChange={event => {
            setFilter(event.target.value)
            setPage(0)
            setSelectedId('')
          }}
        >
          <option value=''>Todos</option>
          {Object.entries(MANUAL_STATES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button className='ghost-button' type='button' disabled={loading || busy} onClick={refresh}>
          Actualizar
        </button>
      </div>
      {loading ? (
        <p role='status'>Consultando pagos...</p>
      ) : (
        <section className='table-surface'>
          <p className='muted'>Pagina {page + 1}</p>
          <table className='manual-responsive-table manual-ledger-table'>
            <thead>
              <tr>
                <th>Cliente / referencia</th>
                <th>Empresa</th>
                <th>Estado</th>
                <th>Fecha</th>
                <th>Total</th>
                <th>Revision</th>
              </tr>
            </thead>
            <tbody>
              {payments
                .filter(payment => !filter || payment.estado === filter)
                .map(payment => (
                  <tr key={payment.id}>
                    <td data-label='Cliente / referencia'>
                      <strong>{payment.summary.clientName || payment.documento}</strong>
                      <span>{payment.referencia}</span>
                    </td>
                    <td data-label='Empresa'>{payment.summary.companyName}</td>
                    <td data-label='Estado'>{MANUAL_STATES[payment.estado]}</td>
                    <td data-label='Fecha'>{manualDate(payment.creado_en)}</td>
                    <td data-label='Total'>{manualAmount(payment.total_centavos)}</td>
                    <td data-label='Revision'>
                      <button type='button' className='ghost-button' disabled={busy} onClick={() => select(payment)}>
                        Revisar
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {!payments.some(payment => !filter || payment.estado === filter) ? <p>No hay pagos en este estado.</p> : null}
        </section>
      )}
      <div className='manual-toolbar'>
        <button
          className='ghost-button'
          type='button'
          disabled={loading || busy || page === 0}
          onClick={() => {
            setSelectedId('')
            setPage(current => current - 1)
          }}
        >
          Anterior
        </button>
        <button
          className='ghost-button'
          type='button'
          disabled={loading || busy || !hasMore}
          onClick={() => {
            setSelectedId('')
            setPage(current => current + 1)
          }}
        >
          Siguiente
        </button>
      </div>
      {selected ? (
        <section className='manual-section' aria-label='Revision del pago'>
          <h2>Revision del pago</h2>
          <ManualPaymentDetails payment={selected} />
          <p>Transaccion informada por el cliente: {selected.summary.transactionNumber || 'No indicada'}</p>
          <p>Llave receptora: {selected.summary.destination.key}</p>
          {selected.estado === 'pendiente_revision' ? (
            <div className='manual-form'>
              <label htmlFor='bank-reference'>Referencia bancaria verificada</label>
              <input
                id='bank-reference'
                value={reference}
                onChange={event => setReference(event.target.value)}
                maxLength={100}
                disabled={busy}
              />
              <label htmlFor='review-note'>Observacion (obligatoria al rechazar)</label>
              <textarea
                id='review-note'
                value={note}
                onChange={event => setNote(event.target.value)}
                maxLength={1000}
                disabled={busy}
              />
              <label className='manual-confirm'>
                <input
                  type='checkbox'
                  checked={confirmed}
                  onChange={event => setConfirmed(event.target.checked)}
                  disabled={busy}
                />
                Verifique en el banco el ingreso, el monto y la empresa receptora.
              </label>
              <div className='manual-toolbar'>
                <button
                  className='primary-button'
                  type='button'
                  disabled={busy || !confirmed || !reference.trim()}
                  onClick={() => review('aprobar')}
                >
                  Aprobar pago
                </button>
                <button
                  className='ghost-button'
                  type='button'
                  disabled={busy || !note.trim()}
                  onClick={() => review('rechazar')}
                >
                  Rechazar comprobante
                </button>
              </div>
            </div>
          ) : null}
          <p className='muted'>
            La aprobacion registra el pago en el portal. La conciliacion de cartera en el sistema contable se realiza
            por separado.
          </p>
          <h3>Historial de revision</h3>
          <ul className='manual-audit'>
            {selected.summary.audit.map((event, index) => (
              <li key={index}>
                <strong>{event.action}</strong> · {manualDate(event.at, true)} · {event.actor}
                {event.note ? <p>{event.note}</p> : null}
                {event.bankReference ? <p>Referencia bancaria: {event.bankReference}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </AdminLayout>
  )
}
