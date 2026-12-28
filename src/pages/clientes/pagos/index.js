import { useEffect, useState } from 'react'
import Link from 'next/link'

import Notice from '../../../components/Notice'
import PageHeader from '../../../components/PageHeader'
import PortalLayout from '../../../components/PortalLayout'
import { withClientSession } from '../../../components/ProtectedPage'
import { apiFetch } from '../../../lib/client/api'
import { formatCents, formatDate } from '../../../lib/format'
import { MANUAL_STATES, manualAmount } from '../../../lib/manual-payments'

export const getServerSideProps = withClientSession()

export default function PagosPage({ session }) {
  const [history, setHistory] = useState({ ordenes: [], pagos: [] })
  const [error, setError] = useState('')
  const [manual, setManual] = useState([])
  const [manualError, setManualError] = useState('')
  const [manualLoading, setManualLoading] = useState(true)

  useEffect(() => {
    apiFetch('/api/client/manual-payments')
      .then(payload => setManual(payload.payments))
      .catch(err => setManualError(err.message))
      .finally(() => setManualLoading(false))
    apiFetch('/api/client/payment-orders')
      .then(payload => setHistory(payload))
      .catch(requestError => setError(requestError.message))
  }, [])

  return (
    <PortalLayout title='Mis pagos' session={session}>
      <PageHeader eyebrow='Pagos' title='Mis pagos' description='Historial de pagos y comprobantes.' />
      <Notice type='error'>{error}</Notice>
      <Notice type='error'>{manualError}</Notice>
      <section className='table-surface'>
        <h2>Pagos por Bre-B / QR</h2>
        {manualLoading ? (
          <p role='status'>Consultando pagos manuales...</p>
        ) : manual.length ? (
          <table className='manual-responsive-table manual-ledger-table'>
            <thead>
              <tr>
                <th>Referencia</th>
                <th>Empresa</th>
                <th>Estado</th>
                <th>Total</th>
                <th>Comprobante</th>
              </tr>
            </thead>
            <tbody>
              {manual.map(payment => (
                <tr key={payment.id}>
                  <td data-label='Referencia'>{payment.referencia}</td>
                  <td data-label='Empresa'>{payment.summary.companyName}</td>
                  <td data-label='Estado'>{MANUAL_STATES[payment.estado]}</td>
                  <td data-label='Total'>{manualAmount(payment.total_centavos)}</td>
                  <td data-label='Comprobante'>
                    <Link className='table-action-link' href={`/clientes/pagos/manual/${payment.id}`}>
                      Ver pago
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No tienes pagos manuales registrados.</p>
        )}
      </section>
      <section className='table-surface'>
        <h2>Órdenes recientes</h2>
        {history.ordenes.length === 0 ? (
          <p className='muted'>No tienes órdenes de pago creadas por este medio.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Referencia</th>
                <th>Pasarela</th>
                <th>Estado</th>
                <th>Fecha</th>
                <th className='right'>Total</th>
              </tr>
            </thead>
            <tbody>
              {history.ordenes.map(order => (
                <tr key={order.id}>
                  <td>{order.proveedor_preferido === 'bold_test' ? <Link className='table-action-link' href={`/clientes/pagos/resultado?provider=bold_test&orderId=${encodeURIComponent(order.id)}`}>{order.referencia}</Link> : order.referencia}</td>
                  <td>{order.proveedor_preferido || '-'}</td>
                  <td>
                    <span className='status-pill'>{order.estado}</span>
                  </td>
                  <td>{formatDate(order.creado_en)}</td>
                  <td className='right'>{formatCents(order.total_centavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className='table-surface'>
        <h2>Pagos aprobados por pasarela</h2>
        {history.pagos.length === 0 ? (
          <p className='muted'>No tienes pagos aprobados por pasarela registrados.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Referencia</th>
                <th>Pasarela</th>
                <th>Transacción</th>
                <th>Fecha</th>
                <th>Comprobante</th>
                <th className='right'>Total</th>
              </tr>
            </thead>
            <tbody>
              {history.pagos.map(payment => (
                <tr key={payment.id}>
                  <td>{payment.referencia}</td>
                  <td>{payment.proveedor}</td>
                  <td>{payment.transaccion_pasarela_id}</td>
                  <td>{formatDate(payment.confirmado_en)}</td>
                  <td>
                    {payment.comprobante_numero ? (
                      <a
                        className='table-action-link'
                        href={payment.comprobante_pdf_url || `/api/payments/receipts/${payment.comprobante_numero}.pdf`}
                        target='_blank'
                        rel='noreferrer'
                      >
                        Ver PDF
                      </a>
                    ) : (
                      <span>Pendiente</span>
                    )}
                  </td>
                  <td className='right'>{formatCents(payment.total_centavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PortalLayout>
  )
}
