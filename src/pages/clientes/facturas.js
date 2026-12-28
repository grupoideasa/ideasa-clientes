import { useEffect, useMemo, useState } from 'react'

import Notice from '../../components/Notice'
import PageHeader from '../../components/PageHeader'
import PortalLayout from '../../components/PortalLayout'
import { withClientSession } from '../../components/ProtectedPage'
import { apiFetch } from '../../lib/client/api'
import { openBoldTest } from '../../lib/client/bold'
import { formatCurrency, formatDate } from '../../lib/format'

export const getServerSideProps = withClientSession()

const DATA_REQUEST_TIMEOUT_MS = 60000
const DATA_PROGRESS_LIMIT = 95

export default function FacturasPage({ session }) {
  const [profile, setProfile] = useState(null)
  const [invoices, setInvoices] = useState([])
  const [selected, setSelected] = useState({})
  const [provider, setProvider] = useState('wompi')
  const [loading, setLoading] = useState(true)
  const [loadProgress, setLoadProgress] = useState(0)
  const [payingKey, setPayingKey] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const startedAt = Date.now()
    const progressTimer = setInterval(() => {
      setLoadProgress(current => {
        const elapsed = Date.now() - startedAt
        const nextProgress = 10 + Math.round((elapsed / DATA_REQUEST_TIMEOUT_MS) * 85)

        return Math.max(current, Math.min(DATA_PROGRESS_LIMIT, nextProgress))
      })
    }, 700)

    setLoading(true)
    setLoadProgress(10)
    setError('')

    Promise.all([
      apiFetch('/api/client/me', { timeoutMs: DATA_REQUEST_TIMEOUT_MS }),
      apiFetch('/api/client/invoices', { timeoutMs: DATA_REQUEST_TIMEOUT_MS })
    ])
      .then(([profilePayload, invoicesPayload]) => {
        if (!active) return

        setProfile(profilePayload)
        setInvoices(invoicesPayload.invoices || [])
      })
      .catch(requestError => {
        if (!active) return

        setError(requestError.message)
      })
      .finally(() => {
        if (!active) return

        clearInterval(progressTimer)
        setLoadProgress(100)
        setLoading(false)
      })

    return () => {
      active = false
      clearInterval(progressTimer)
    }
  }, [])

  const selectedInvoices = useMemo(() => invoices.filter(invoice => selected[invoice.id]), [invoices, selected])
  const selectedInvoiceGroups = useMemo(
    () =>
      Object.values(
        selectedInvoices.reduce((groups, invoice) => {
          const key = invoice.empresa || 'IDEASA'

          if (!groups[key]) {
            groups[key] = {
              empresa: invoice.empresa,
              empresaNombre: invoice.empresaNombre || invoice.empresa || 'IDEASA',
              facturas: 0,
              total: 0,
              invoices: []
            }
          }

          groups[key].facturas += 1
          groups[key].total += Number(invoice.importe || 0)
          groups[key].invoices.push(invoice)

          return groups
        }, {})
      ).sort((a, b) => String(a.empresa || '').localeCompare(String(b.empresa || ''))),
    [selectedInvoices]
  )
  const total = selectedInvoices.reduce((sum, invoice) => sum + Number(invoice.importe || 0), 0)
  const totalCartera = invoices.reduce((sum, invoice) => sum + Number(invoice.importe || 0), 0)
  const vencidas = invoices.filter(invoice => Number(invoice.diasPendientes || 0) > 0)
  const porVencer = invoices.filter(invoice => Number(invoice.diasPendientes || 0) <= 0)
  const carteraVencida = vencidas.reduce((sum, invoice) => sum + Number(invoice.importe || 0), 0)
  const carteraPorEmpresa = useMemo(() => {
    const accounts = profile?.client?.accounts || session?.accounts || []
    const groups = accounts.reduce((currentGroups, account) => {
      const key = account.empresa || 'IDEASA'

      currentGroups[key] = {
        empresa: account.empresa,
        empresaNombre: account.empresaNombre || account.empresa || 'IDEASA',
        facturas: 0,
        total: 0
      }

      return currentGroups
    }, {})

    invoices.forEach(invoice => {
      const key = invoice.empresa || 'IDEASA'

      if (!groups[key]) {
        groups[key] = {
          empresa: invoice.empresa,
          empresaNombre: invoice.empresaNombre || invoice.empresa || 'IDEASA',
          facturas: 0,
          total: 0
        }
      }

      groups[key].facturas += 1
      groups[key].total += Number(invoice.importe || 0)
    })

    return Object.values(groups)
  }, [invoices, profile, session])
  const proximoVencimiento = [...invoices]
    .filter(invoice => invoice.fechaVencimiento)
    .sort((a, b) => new Date(a.fechaVencimiento) - new Date(b.fechaVencimiento))[0]

  function toggleInvoice(invoiceId) {
    setSelected(current => ({ ...current, [invoiceId]: !current[invoiceId] }))
  }

  const splitCompanyPayment = ['wompi', 'manual', 'bold'].includes(provider) && selectedInvoiceGroups.length > 1
  const hasBoldCompany = (profile?.client?.accounts || session?.accounts || []).some(account => ['002', '003'].includes(account.empresa)) || invoices.some(invoice => ['002', '003'].includes(invoice.empresa))
  const boldUnavailable = provider === 'bold' && new Set(selectedInvoices.map(invoice => invoice.empresa)).size > 1
  const paying = Boolean(payingKey)

  async function startPayment(invoicesForPayment = selectedInvoices, paymentKey = 'selected') {
    if (!Array.isArray(invoicesForPayment) || invoicesForPayment.length === 0) return
    if (provider === 'bold' && new Set(invoicesForPayment.map(invoice => invoice.empresa)).size !== 1) {
      setError('Selecciona facturas de una sola empresa para Bold.')
      return
    }

    setPayingKey(paymentKey)
    setError('')

    try {
      const orderPayload = await apiFetch(provider === 'manual' ? '/api/client/manual-payments' : '/api/client/payment-orders', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          invoices: invoicesForPayment.map(invoice => ({
            empresa: invoice.empresa,
            serie: invoice.serie,
            numero: invoice.numero
          }))
        })
      })
      if (provider === 'manual') {
        window.location.href = `/clientes/pagos/manual/${orderPayload.payment.id}`
        return
      }
      const attemptPayload = await apiFetch('/api/payments/create-attempt', {
        method: 'POST',
        body: JSON.stringify({ orderId: orderPayload.order.id, provider })
      })

      if (provider === 'bold') {
        await openBoldTest(attemptPayload.boldConfig)
        setPayingKey('')
        return
      }
      window.location.href = attemptPayload.checkoutUrl
    } catch (requestError) {
      setError(requestError.message)
      setPayingKey('')
    }
  }

  const client = profile?.client
  const finance = profile?.finance

  return (
    <PortalLayout title='Facturas pendientes de pago' session={session}>
      <PageHeader
        eyebrow='Cartera'
        title='Facturas pendientes de pago'
        description='Facturas y saldos pendientes por empresa.'
        actions={
          <div className='segmented-control' aria-label='Pasarela'>
            <button className={provider === 'wompi' ? 'active' : ''} type='button' onClick={() => setProvider('wompi')}>
              <svg className='payment-provider-icon' viewBox='0 0 24 24' aria-hidden='true'>
                <rect x='3' y='5' width='18' height='14' rx='2' />
                <path d='M3 10h18' />
                <path d='M7 15h3' />
              </svg>
              Wompi
            </button>
            <button className={provider === 'manual' ? 'active' : ''} type='button' disabled={paying} onClick={() => setProvider('manual')}>
              Bre-B / QR
            </button>
            {hasBoldCompany ? (
              <button aria-label='Bold' title='Bold · Pruebas 002 y 003' className={provider === 'bold' ? 'active' : ''} type='button' disabled={paying} onClick={() => setProvider('bold')}>
                <img src='/images/payments/bold-official.svg' alt='' width='68' height='24' />
              </button>
            ) : null}
          </div>
        }
      />
      <Notice type='error'>{error}</Notice>
      {provider === 'bold' ? <Notice>Bold · Ambiente de pruebas · No se aplica a cartera real</Notice> : null}
      {loading ? (
        <div className='request-progress data-progress' role='status' aria-live='polite'>
          <div className='request-progress-header'>
            <span>Consultando facturas y cartera</span>
            <strong>{loadProgress}%</strong>
          </div>
          <div className='request-progress-track' aria-hidden='true'>
            <span style={{ width: `${loadProgress}%` }} />
          </div>
          <small>Estamos trayendo la información del cliente, facturas pendientes y resumen financiero.</small>
        </div>
      ) : null}
      <section className='client-overview panel'>
        <div>
          <span className='avatar-initial large'>{(client?.nombre || session?.nombre || 'C').slice(0, 1)}</span>
        </div>
        <div>
          <p className='eyebrow'>{client?.empresaNombre || session?.empresaNombre || 'IDEASA'}</p>
          <h2>{client?.razonSocial || client?.nombre || session?.nombre || 'Cliente'}</h2>
          <p>
            {client?.documento || session?.documento || 'NIT/Cédula'} · {client?.estado || 'Activo'}
          </p>
        </div>
      </section>
      <section className='metrics-grid'>
        <div className='metric-card'>
          <span>Saldo pendiente</span>
          <strong>{formatCurrency(totalCartera)}</strong>
          <small>{invoices.length} factura(s)</small>
        </div>
        <div className='metric-card danger'>
          <span>Cartera vencida</span>
          <strong>{formatCurrency(carteraVencida)}</strong>
          <small>{vencidas.length} factura(s) vencida(s)</small>
        </div>
        <div className='metric-card'>
          <span>Por vencer</span>
          <strong>{porVencer.length}</strong>
          <small>Próximo: {formatDate(proximoVencimiento?.fechaVencimiento)}</small>
        </div>
        <div className='metric-card'>
          <span>Cupo disponible</span>
          <strong>{formatCurrency(finance?.cupoDisponible)}</strong>
          <small>Deuda total: {formatCurrency(finance?.totalDeuda)}</small>
        </div>
      </section>
      {carteraPorEmpresa.length > 1 ? (
        <section className='company-balance-strip' aria-label='Saldo por empresa'>
          {carteraPorEmpresa.map(company => (
            <div key={company.empresa || company.empresaNombre}>
              <span>{company.empresaNombre}</span>
              <strong>{formatCurrency(company.total)}</strong>
              <small>
                {company.empresa} - {company.facturas} factura(s)
              </small>
            </div>
          ))}
        </section>
      ) : null}
      <section className='summary-band'>
        <div>
          <span>Seleccionadas</span>
          <strong>{selectedInvoices.length}</strong>
        </div>
        <div>
          <span>Total a pagar</span>
          <strong>{formatCurrency(total)}</strong>
        </div>
        {splitCompanyPayment ? (
          <div className='payment-split-actions' aria-label='Pagos por empresa'>
            {selectedInvoiceGroups.map(group => {
              const key = group.empresa || group.empresaNombre

              return (
                <button
                  key={key}
                  type='button'
                  className='primary-button'
                  disabled={paying}
                  onClick={() => startPayment(group.invoices, key)}
                >
                  {payingKey === key
                    ? 'Creando pago...'
                    : `Pagar ${provider === 'manual' ? 'por Bre-B: ' : provider === 'bold' ? 'por Bold: ' : ''}${group.empresaNombre} - ${formatCurrency(group.total)}`}
                </button>
              )
            })}
          </div>
        ) : (
          <button
            type='button'
            className='primary-button'
            disabled={selectedInvoices.length === 0 || paying || boldUnavailable}
            onClick={() => startPayment(selectedInvoices)}
          >
            {paying ? 'Creando pago...' : provider === 'manual' ? 'Pagar por Bre-B / QR' : provider === 'bold' ? 'Pagar por Bold' : 'Pagar selección'}
          </button>
        )}
      </section>
      <section className='table-surface'>
        {loading ? (
          <p className='muted'>Cargando facturas...</p>
        ) : invoices.length === 0 ? (
          <p className='muted'>No tienes facturas pendientes registradas.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Seleccionar</th>
                <th>Factura</th>
                <th>Empresa</th>
                <th>Emisión</th>
                <th>Vence</th>
                <th>Días</th>
                <th>Edad cartera</th>
                <th className='right'>Valor</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map(invoice => (
                <tr key={invoice.id}>
                  <td>
                    <input
                      type='checkbox'
                      checked={Boolean(selected[invoice.id])}
                      onChange={() => toggleInvoice(invoice.id)}
                      aria-label={`Seleccionar factura ${invoice.numero}`}
                    />
                  </td>
                  <td>
                    <strong>{invoice.numero}</strong>
                    <span>{invoice.serie || 'Sin serie'}</span>
                  </td>
                  <td>
                    <strong>{invoice.empresaNombre || invoice.empresa}</strong>
                    <span>{invoice.empresa}</span>
                  </td>
                  <td>{formatDate(invoice.fechaDocumento)}</td>
                  <td>{formatDate(invoice.fechaVencimiento)}</td>
                  <td>{invoice.diasPendientes ?? '-'}</td>
                  <td>{invoice.edadCartera || '-'}</td>
                  <td className='right'>{formatCurrency(invoice.importe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PortalLayout>
  )
}
