import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'

import AdminLayout from './AdminLayout'
import Notice from './Notice'
import { OrderDetail } from './CustomerOrders'
import { apiFetch } from '../lib/client/api'
import { formatCurrency, formatDate } from '../lib/format'
import { ORDER_STATES, orderTotals } from '../lib/orders'
import { demoOrder, readDemoOrders, writeDemoOrders } from '../lib/order-demo'

export default function SellerOrders({ session, demo = false }) {
  const router = useRouter()
  const [orders, setOrders] = useState(demo ? [demoOrder()] : [])
  const [selected, setSelected] = useState(demo ? demoOrder() : null)
  const [filter, setFilter] = useState('todos')
  const [loading, setLoading] = useState(!demo)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [dirty, setDirty] = useState(false)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const payload = await apiFetch('/api/admin/orders', { timeoutMs: 60000 })
      setOrders(payload.orders)
      const match = payload.orders.find(
        order => String(order.id) === String(router.query.id) && order.kind === router.query.tipo
      )
      setSelected(match || null)
      setDirty(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (demo) {
      const saved = readDemoOrders()
      setOrders(saved)
      setSelected(saved[0] || null)
    } else if (router.isReady) load()
  }, [demo, router.isReady])

  function select(order) {
    if (dirty && !window.confirm('Tienes cambios sin guardar. ¿Quieres descartarlos?')) return
    setSelected({ ...order, lines: order.lines.map(line => ({ ...line })) })
    setDirty(false)
    setError('')
    setMessage('')
  }

  function edit(update) {
    setSelected(current => ({ ...current, ...update }))
    setDirty(true)
  }

  async function save(action) {
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const body = {
        kind: selected.kind,
        id: selected.id,
        version: selected.version,
        state: selected.state === 'recibido' ? 'en_revision' : selected.state,
        sellerNote: selected.sellerNote,
        lines: selected.lines,
        action
      }
      if (demo && ['cotizada', 'confirmado'].includes(body.state) && orderTotals(selected.lines).missingPrices)
        throw new Error('Completa todos los precios antes de confirmar o terminar la cotización.')
      const order = demo
        ? {
            ...selected,
            state: body.state,
            version: selected.version + 1,
            subtotal: orderTotals(selected.lines).subtotal,
            missingPrices: orderTotals(selected.lines).missingPrices
          }
        : (await apiFetch('/api/admin/orders', { method: 'PATCH', timeoutMs: 90000, body: JSON.stringify(body) })).order
      const next = orders.map(item => (item.number === order.number ? order : item))
      setOrders(next)
      if (demo) writeDemoOrders(next)
      setSelected(order)
      setDirty(false)
      setMessage(
        demo
          ? 'Cambios simulados. No se modificaron datos reales ni se enviaron correos.'
          : action === 'retry_email'
          ? order.notification === 'enviado'
            ? 'Aviso enviado al vendedor.'
            : 'El aviso no pudo enviarse. Revisa SMTP y el correo del vendedor.'
          : 'Cambios guardados. El cliente puede ver la actualización en Mis pedidos.'
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const locked = !selected || (['guardando', 'confirmado', 'cancelado'].includes(selected.state) && !dirty)
  const visible = orders.filter(
    order =>
      filter === 'todos' ||
      (filter === 'pendientes' ? ['recibido', 'en_revision', 'guardando'].includes(order.state) : order.kind === filter)
  )

  return (
    <AdminLayout title='Pedidos y cotizaciones' session={session}>
      {demo ? (
        <div className='order-demo-banner'>
          <span>
            <b>Panel de demostración</b> · Puedes editar los datos de ejemplo.
          </span>
          <Link href='/demo/pedidos'>Ver experiencia del cliente →</Link>
        </div>
      ) : null}
      <div className='order-stats'>
        {[
          ['Solicitudes', orders.length],
          ['Por revisar', orders.filter(order => ['recibido', 'en_revision'].includes(order.state)).length],
          ['Cotizaciones', orders.filter(order => order.kind === 'cotizacion').length]
        ].map(([label, value]) => (
          <div className='order-card' key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <Notice>{message}</Notice>
      <Notice type='error'>{error}</Notice>
      <div className='order-review-layout'>
        <section className='order-card'>
          <div className='order-review-list-header'>
            <h2>Bandeja de solicitudes</h2>
            <label className='sr-only' htmlFor='order-filter'>
              Filtrar solicitudes
            </label>
            <select id='order-filter' value={filter} onChange={event => setFilter(event.target.value)}>
              <option value='todos'>Todas</option>
              <option value='pendientes'>Por revisar</option>
              <option value='pedido'>Pedidos</option>
              <option value='cotizacion'>Cotizaciones</option>
            </select>
            {!demo ? (
              <button
                className='ghost-button'
                disabled={saving || loading}
                onClick={() => {
                  if (!dirty || window.confirm('¿Descartar cambios y actualizar la bandeja?')) load()
                }}
              >
                Actualizar
              </button>
            ) : null}
          </div>
          {loading ? (
            <p className='order-empty'>Consultando solicitudes…</p>
          ) : !visible.length ? (
            <p className='order-empty'>No hay solicitudes en esta vista.</p>
          ) : (
            visible.map(order => (
              <button
                key={order.number}
                disabled={saving}
                className={`order-review-item ${selected?.number === order.number ? 'active' : ''}`}
                onClick={() => select(order)}
              >
                <span>
                  <b>{order.number}</b>
                  <small>{formatDate(order.date)}</small>
                </span>
                <strong>{order.clientName}</strong>
                <span>
                  <span className={`order-tag ${order.kind === 'cotizacion' ? 'quote' : ''}`}>
                    {order.kind === 'cotizacion' ? 'Cotización' : 'Pedido'}
                  </span>
                  <small>{ORDER_STATES[order.state] || 'Registro incompleto'}</small>
                </span>
              </button>
            ))
          )}
        </section>
        <section className='order-card order-review-editor'>
          {selected ? (
            <>
              <div className='order-review-title'>
                <div>
                  <span className='eyebrow'>Revisión comercial</span>
                  <h2>{selected.number}</h2>
                  <p>{selected.clientName}</p>
                </div>
                <span className={`order-tag ${selected.kind === 'cotizacion' ? 'quote' : ''}`}>
                  {selected.kind === 'cotizacion' ? 'Cotización' : 'Pedido'}
                </span>
              </div>
              <OrderDetail order={{ ...selected, ...orderTotals(selected.lines) }} />
              <div className='order-divider' />
              <h3>Ajustar cantidades y precios</h3>
              <p className='muted'>
                Usa la misma base tributaria de la tarifa:{' '}
                {selected.includesTax ? 'precios con IVA' : 'valores antes de IVA'}.
              </p>
              <div className='order-table-scroll'>
                <table className='order-table'>
                  <thead>
                    <tr>
                      <th>Referencia</th>
                      <th>Cantidad</th>
                      <th>Precio unitario COP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.lines.map(line => (
                      <tr key={line.id}>
                        <td>{line.reference}</td>
                        <td>
                          <input
                            type='number'
                            min='1'
                            max='100000'
                            step='1'
                            value={line.quantity}
                            disabled={locked || saving}
                            aria-label={`Cantidad de ${line.reference}`}
                            onChange={event =>
                              edit({
                                lines: selected.lines.map(item =>
                                  item.id === line.id ? { ...item, quantity: Number(event.target.value) } : item
                                )
                              })
                            }
                          />
                        </td>
                        <td>
                          <input
                            type='number'
                            min='0.01'
                            max='1000000000'
                            step='0.01'
                            placeholder='Por cotizar'
                            value={line.price ?? ''}
                            disabled={locked || saving}
                            aria-label={`Precio de ${line.reference}`}
                            onChange={event =>
                              edit({
                                lines: selected.lines.map(item =>
                                  item.id === line.id
                                    ? { ...item, price: event.target.value === '' ? null : Number(event.target.value) }
                                    : item
                                )
                              })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className='order-fields'>
                <label>
                  Estado
                  <select
                    value={selected.state}
                    disabled={locked || saving}
                    onChange={event => edit({ state: event.target.value })}
                  >
                    <option value='recibido' disabled>
                      Recibido
                    </option>
                    <option value='en_revision'>En revisión</option>
                    {selected.kind === 'cotizacion' ? (
                      <option value='cotizada'>Cotización lista para el cliente</option>
                    ) : (
                      <option value='confirmado'>Confirmado</option>
                    )}
                    <option value='cancelado'>Cancelado</option>
                    {selected.state === 'guardando' ? <option value='guardando'>Registro incompleto</option> : null}
                  </select>
                </label>
                <label>
                  Respuesta para el cliente
                  <textarea
                    rows='3'
                    maxLength='2000'
                    value={selected.sellerNote || ''}
                    disabled={locked || saving}
                    onChange={event => edit({ sellerNote: event.target.value })}
                    placeholder='Disponibilidad, plazo del proveedor o condiciones de entrega…'
                  />
                </label>
              </div>
              {!locked ? (
                <button className='primary-button order-submit' disabled={saving} onClick={() => save('save')}>
                  {saving ? 'Guardando…' : 'Guardar revisión'}
                </button>
              ) : (
                <p className='muted'>
                  {selected.state === 'guardando'
                    ? 'Registro incompleto: requiere revisión técnica antes de continuar.'
                    : 'Esta solicitud está cerrada.'}
                </p>
              )}
              <div className='order-notification'>
                <span>
                  Correo al vendedor:{' '}
                  <b>
                    {{
                      enviado: 'aceptado por SMTP',
                      fallido: 'envío fallido',
                      pendiente: 'pendiente',
                      sin_destinatario: 'falta correo de destino',
                      simulado: 'simulado'
                    }[selected.notification] || selected.notification}
                  </b>
                </span>
                {selected.notification !== 'enviado' && selected.state !== 'guardando' ? (
                  <button className='ghost-button' disabled={saving || dirty} onClick={() => save('retry_email')}>
                    Reintentar aviso
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <div className='order-empty'>
              <span className='order-empty-symbol' aria-hidden='true'>
                ▤
              </span>
              <h2>Selecciona una solicitud</h2>
              <p>Revisa sus productos, completa precios y responde al cliente.</p>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  )
}
