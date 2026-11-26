import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'

import PortalLayout from './PortalLayout'
import Notice from './Notice'
import { apiFetch } from '../lib/client/api'
import { formatCurrency, formatDate } from '../lib/format'
import {
  ORDER_STATES,
  hasPrice,
  orderTotals,
  stockWarning,
  validateOrderLines,
  validateOrderDelivery
} from '../lib/orders'
import { demoContext, demoOrder, demoProducts, readDemoOrders, writeDemoOrders } from '../lib/order-demo'
import { searchDemoArticles } from '../lib/order-search'
import { OrderFlowSteps, OrderFlowSummary, OrderFlowIcon, OrderReceived } from './OrderFlow'
import OrderProductSearch from './OrderProductSearch'

export function OrderDetail({ order }) {
  return (
    <div className='order-detail'>
      <div className='order-detail-meta'>
        <span>
          <b>Empresa</b>
          {order.empresa === '002' ? 'Pinturas Idea' : 'Pinturas Industriales'}
        </span>
        <span>
          <b>Tarifa</b>
          {order.tariffName}
        </span>
        <span>
          <b>Vendedor</b>
          {order.sellerName}
        </span>
      </div>
      <div className='order-table-scroll'>
        <table className='order-table'>
          <thead>
            <tr>
              <th>Artículo</th>
              <th>Cantidad</th>
              <th>Precio unitario</th>
              <th>Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map(line => (
              <tr key={line.id}>
                <td>
                  <strong>{line.name}</strong>
                  <small>{line.reference}</small>
                  {stockWarning(line) ? <small className='order-warning-text'>{stockWarning(line)}</small> : null}
                </td>
                <td>{line.quantity}</td>
                <td>
                  {hasPrice(line.price) ? (
                    formatCurrency(line.price)
                  ) : (
                    <span className='order-tag quote'>Por cotizar</span>
                  )}
                </td>
                <td>{hasPrice(line.price) ? formatCurrency(line.price * line.quantity) : 'Pendiente'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className='order-detail-total'>
        {order.missingPrices ? 'Subtotal provisional' : 'Subtotal'}: <strong>{formatCurrency(order.subtotal)}</strong>
      </p>
      <p className='muted'>
        {order.includesTax ? 'Precios con IVA.' : 'Valores antes de IVA.'} Flete y fecha de entrega por confirmar con tu
        vendedor.
      </p>
      <p>
        <b>Entrega:</b> {order.address || 'Por confirmar'}
      </p>
      {order.contactName || order.contactPhone ? (
        <p>
          <b>Persona de contacto:</b> {order.contactName || 'Por confirmar'}
          {order.contactPhone ? ` · ${order.contactPhone}` : ''}
        </p>
      ) : null}
      {order.note ? (
        <p>
          <b>Tu observación:</b> {order.note}
        </p>
      ) : null}
      {order.sellerNote ? (
        <div className='order-callout'>
          <b>Respuesta del vendedor</b>
          <p>{order.sellerNote}</p>
        </div>
      ) : null}
    </div>
  )
}

export default function CustomerOrders({ session, demo = false, liveCatalog = false }) {
  const accounts = session.accounts || []
  const [tab, setTab] = useState('new')
  const [step, setStep] = useState(1)
  const [furthestStep, setFurthestStep] = useState(1)
  const [completedOrder, setCompletedOrder] = useState(null)
  const [empresa, setEmpresa] = useState(accounts[0]?.empresa || '')
  const [context, setContext] = useState(demo && !liveCatalog ? demoContext : null)
  const [query, setQuery] = useState('')
  const [searchField, setSearchField] = useState('all')
  const [searchVersion, setSearchVersion] = useState(0)
  const [products, setProducts] = useState(demo && !liveCatalog ? demoProducts : [])
  const [searchLimit, setSearchLimit] = useState(30)
  const [resultTotal, setResultTotal] = useState(demo && !liveCatalog ? demoProducts.length : 0)
  const [lines, setLines] = useState(
    demo && !liveCatalog
      ? [
          { ...demoProducts[0], quantity: 2 },
          { ...demoProducts[1], quantity: 5 },
          { ...demoProducts[3], quantity: 1 }
        ]
      : []
  )
  const [slots, setSlots] = useState(10)
  const [address, setAddress] = useState(demo && !liveCatalog ? demoContext.address : '')
  const [contactName, setContactName] = useState(demo ? session.nombre || '' : '')
  const [contactPhone, setContactPhone] = useState('')
  const [note, setNote] = useState('')
  const [orders, setOrders] = useState(demo ? [demoOrder()] : [])
  const [openOrder, setOpenOrder] = useState(null)
  const [acceptingQuote, setAcceptingQuote] = useState(null)
  const [pendingCompany, setPendingCompany] = useState(null)
  const [loading, setLoading] = useState(!demo || liveCatalog)
  const [historyLoading, setHistoryLoading] = useState(!demo)
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const requestId = useRef(null)
  const initializedCompany = useRef('')
  const flowRef = useRef(null)
  const previousStep = useRef(1)
  const totals = orderTotals(lines)
  const shortages = lines.filter(line => line.stock !== null && line.quantity > line.stock).length
  const productsValid = Boolean(
    context &&
      lines.length &&
      lines.every(
        line => Number.isInteger(Number(line.quantity)) && Number(line.quantity) >= 1 && Number(line.quantity) <= 100000
      )
  )
  const draftOrder = {
    ...totals,
    lines,
    empresa,
    address,
    contactName,
    contactPhone,
    note,
    tariffName: context?.tariffName,
    sellerName: context?.sellerName,
    includesTax: context?.includesTax
  }

  useEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    flowRef.current?.focus({ preventScroll: true })
    flowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [step])

  useEffect(() => {
    if (demo) {
      setOrders(readDemoOrders())
      return
    }
    let active = true
    setHistoryLoading(true)
    apiFetch('/api/client/orders', { timeoutMs: 60000 })
      .then(payload => {
        if (active) setOrders(payload.orders)
      })
      .catch(err => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setHistoryLoading(false)
      })
    return () => {
      active = false
    }
  }, [demo, tab])

  useEffect(() => {
    if (demo && !liveCatalog) {
      setContext({
        ...demoContext,
        empresa,
        companyName: accounts.find(account => account.empresa === empresa)?.empresaNombre
      })
      const results = searchDemoArticles(demoProducts, query, searchField)
      setProducts(results)
      setResultTotal(results.length)
      return
    }
    let active = true
    setLoading(true)
    if (searchLimit === 30) {
      setProducts([])
      setResultTotal(0)
    }
    const timer = setTimeout(() => {
      apiFetch(
        `${demo ? '/api/demo/catalog' : '/api/client/catalog'}?empresa=${encodeURIComponent(
          empresa
        )}&q=${encodeURIComponent(query)}&field=${searchField}&limit=${searchLimit}`,
        {
          timeoutMs: 60000
        }
      )
        .then(payload => {
          if (!active) return
          setError('')
          setContext(payload.context)
          setProducts(payload.products)
          setResultTotal(payload.total ?? payload.products.length)
          if (initializedCompany.current !== empresa) {
            setAddress(payload.context.address)
            setContactName(payload.context.contactName || session.nombre || '')
            setContactPhone(payload.context.contactPhone || '')
            initializedCompany.current = empresa
          }
        })
        .catch(err => {
          if (active) {
            setProducts([])
            setResultTotal(0)
            setError(err.message)
          }
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [empresa, query, demo, liveCatalog, searchField, searchVersion, searchLimit])

  function changed() {
    requestId.current = null
    setFurthestStep(current => Math.min(current, step))
    setMessage('')
  }

  function goToStep(next) {
    if (sending || completedOrder || next < 1 || next > 3 || next > furthestStep + 1) return
    try {
      if (next > 1) {
        validateOrderLines(lines)
        if (!context) throw new Error('Espera a que cargue la tarifa de tu cuenta.')
      }
      if (next === 3) validateOrderDelivery({ address, contactName, contactPhone })
      setError('')
      setStep(next)
      setFurthestStep(current => Math.max(current, next))
    } catch (err) {
      setError(err.message)
    }
  }

  function startNewOrder() {
    setCompletedOrder(null)
    setStep(1)
    setFurthestStep(1)
    setLines([])
    setSlots(10)
    setNote('')
    setMessage('')
    setError('')
    requestId.current = null
  }

  function add(product) {
    changed()
    setError('')
    setLines(current => {
      if (current.some(line => line.id === product.id))
        return current.map(line =>
          line.id === product.id ? { ...line, quantity: Math.min(100000, line.quantity + 1) } : line
        )
      if (current.length >= 100) {
        setError('Puedes agregar hasta 100 artículos.')
        return current
      }
      return [...current, { ...product, quantity: 1 }]
    })
  }

  function changeCompany(value, confirmed = false) {
    if (lines.length && !confirmed) {
      setPendingCompany(value)
      return
    }
    setPendingCompany(null)
    changed()
    setEmpresa(value)
    setLines([])
    setProducts([])
    setQuery('')
    setSearchLimit(30)
    setContext(null)
    setError('')
  }

  async function submit() {
    if (sending || step !== 3 || completedOrder) return
    setSending(true)
    setError('')
    setMessage('')
    try {
      validateOrderLines(lines)
      const delivery = validateOrderDelivery({ address, contactName, contactPhone })
      let payload
      if (demo) {
        payload = {
          order: {
            ...demoOrder(),
            ...context,
            id: Date.now(),
            date: new Date().toISOString(),
            number: `${totals.kind === 'cotizacion' ? 'COT' : 'PED'}-DEMO-${orders.length + 1}`,
            kind: totals.kind,
            lines,
            ...totals,
            ...delivery,
            note,
            empresa,
            state: 'recibido',
            notification: 'simulado'
          }
        }
      } else {
        requestId.current ||= crypto.randomUUID()
        payload = await apiFetch('/api/client/orders', {
          method: 'POST',
          timeoutMs: 90000,
          body: JSON.stringify({
            requestId: requestId.current,
            empresa,
            lines: lines.map(line => ({ id: line.id, quantity: Number(line.quantity), price: line.price })),
            ...delivery,
            note
          })
        })
      }
      if (payload.reviewRequired) {
        setLines(payload.lines)
        setContext(payload.context)
        requestId.current = null
        setMessage(
          'Los precios cambiaron. Actualizamos tu solicitud; revisa los valores y vuelve a confirmar el envío.'
        )
        return
      }
      const order = payload.order
      const nextOrders = [order, ...orders.filter(item => item.number !== order.number)]
      setOrders(nextOrders)
      if (demo) writeDemoOrders(nextOrders)
      setLines([])
      setNote('')
      requestId.current = null
      setCompletedOrder(order)
      setStep(4)
      setFurthestStep(4)
      setOpenOrder(order.number)
      setMessage('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  async function acceptQuote(order) {
    setSending(true)
    setError('')
    setMessage('')
    try {
      if (demo) {
        const accepted = {
          ...order,
          id: Date.now(),
          date: new Date().toISOString(),
          kind: 'pedido',
          number: `PED-DEMO-${orders.length + 1}`,
          state: 'recibido',
          version: 1,
          notification: 'simulado',
          convertedOrderId: null
        }
        const next = [
          accepted,
          ...orders.map(item =>
            item.number === order.number ? { ...item, state: 'confirmado', convertedOrderId: accepted.id } : item
          )
        ]
        setOrders(next)
        writeDemoOrders(next)
        setOpenOrder(accepted.number)
        setMessage('Aceptación simulada. Se generó un pedido de ejemplo, sin modificar datos reales.')
        return
      }
      const payload = await apiFetch('/api/client/orders', {
        method: 'POST',
        timeoutMs: 90000,
        body: JSON.stringify({ action: 'accept_quotation', id: order.id, version: order.version })
      })
      setOrders(current => [
        payload.order,
        ...current
          .filter(item => item.number !== payload.order.number)
          .map(item =>
            item.number === order.number ? { ...item, state: 'confirmado', convertedOrderId: payload.order.id } : item
          )
      ])
      setOpenOrder(payload.order.number)
      setMessage(
        `Cotización aceptada. Se creó el pedido ${payload.order.number} para revisión y coordinación de entrega.`
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
      setAcceptingQuote(null)
    }
  }

  return (
    <PortalLayout title='Mis pedidos' session={session}>
      {demo ? (
        <div className='order-demo-banner'>
          <span>
            <b>Vista de demostración</b> ·{' '}
            {liveCatalog
              ? 'Catálogo real · Tarifa Público. Pedidos y correos simulados.'
              : 'Datos de ejemplo. Sin pedidos ni correos reales.'}
          </span>
          <Link href='/demo/pedidos-vendedor'>Ver panel del vendedor →</Link>
        </div>
      ) : null}
      <section className='order-page-heading'>
        <div>
          <h1>{tab === 'new' ? 'Crea tu pedido, paso a paso.' : 'Mis pedidos y cotizaciones'}</h1>
          <p className='muted'>Consulta los precios de tu cuenta y envía tu solicitud al vendedor.</p>
        </div>
      </section>
      <div className='order-tabs' role='tablist' aria-label='Pedidos'>
        <button
          role='tab'
          aria-selected={tab === 'new'}
          className={tab === 'new' ? 'active' : ''}
          onClick={() => setTab('new')}
        >
          Nuevo pedido
        </button>
        <button
          role='tab'
          aria-selected={tab === 'history'}
          className={tab === 'history' ? 'active' : ''}
          onClick={() => setTab('history')}
        >
          Mis pedidos y cotizaciones <span>{orders.length}</span>
        </button>
      </div>
      <Notice>{message}</Notice>
      <Notice type='error'>{error}</Notice>
      {pendingCompany ? (
        <div className='order-callout' role='status'>
          <b>Cambiar de empresa vaciará los artículos seleccionados.</b>
          <p>Consultaremos la tarifa y existencias de la otra empresa.</p>
          <button className='primary-button' onClick={() => changeCompany(pendingCompany, true)}>
            Cambiar empresa y vaciar solicitud
          </button>{' '}
          <button className='ghost-button' onClick={() => setPendingCompany(null)}>
            Conservar mi solicitud
          </button>
        </div>
      ) : null}
      {tab === 'new' ? (
        <div className='order-flow' ref={flowRef} tabIndex={-1}>
          <OrderFlowSteps
            current={step}
            furthest={furthestStep}
            submitted={Boolean(completedOrder)}
            busy={sending}
            onChange={goToStep}
          />
          <section className='order-card order-account-bar'>
            <label>
              Empresa
              <select
                value={empresa}
                onChange={event => changeCompany(event.target.value)}
                disabled={sending || step !== 1 || Boolean(completedOrder)}
              >
                {accounts.map(account => (
                  <option key={account.empresa} value={account.empresa}>
                    {account.empresaNombre}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <small>Tu tarifa</small>
              <strong>{context?.tariffName || 'Consultando…'}</strong>
            </div>
            <div>
              <small>Te acompaña</small>
              <strong>{context?.sellerName || 'Tu equipo comercial'}</strong>
            </div>
          </section>
          {step === 4 && completedOrder ? (
            <OrderReceived
              order={completedOrder}
              demo={demo}
              onHistory={() => {
                setOpenOrder(completedOrder.number)
                setTab('history')
              }}
              onNew={startNewOrder}
            >
              <OrderDetail order={completedOrder} />
            </OrderReceived>
          ) : (
            <>
              <OrderFlowSummary lines={lines} totals={totals} context={context} shortages={shortages} />
              {step === 1 ? (
                <section className='order-card order-selected-products order-full-width'>
                  <div className='order-section-title'>
                    <span className='order-step'>
                      <OrderFlowIcon name='products' />
                    </span>
                    <div>
                      <h2>Tu pedido</h2>
                      <p>Agrega productos con el buscador y ajusta las cantidades aquí.</p>
                    </div>
                    <span className='order-count'>
                      {lines.length} {lines.length === 1 ? 'artículo' : 'artículos'}
                    </span>
                  </div>
                  <OrderProductSearch
                    query={query}
                    onQueryChange={value => {
                      setQuery(value)
                      setSearchLimit(30)
                    }}
                    field={searchField}
                    onFieldChange={value => {
                      setSearchField(value)
                      setSearchLimit(30)
                    }}
                    products={products}
                    total={resultTotal}
                    loading={loading}
                    limit={searchLimit}
                    onMore={() => setSearchLimit(current => Math.min(300, current + 30))}
                    onSearch={() => setSearchVersion(current => current + 1)}
                    onAdd={add}
                    lines={lines}
                    disabled={sending}
                  />
                  <div className='order-table-scroll'>
                    <table className='order-table order-cart'>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Artículo / Referencia</th>
                          <th>Cantidad</th>
                          <th>Precio unit.</th>
                          <th>Subtotal</th>
                          <th>
                            <span className='sr-only'>Eliminar</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((line, index) => (
                          <tr key={line.id}>
                            <td>{String(index + 1).padStart(2, '0')}</td>
                            <td>
                              <strong>{line.name}</strong>
                              <small>{line.reference}</small>
                              <small className='order-cart-unit-price'>
                                {hasPrice(line.price)
                                  ? `${formatCurrency(line.price)} / unidad`
                                  : 'Precio por confirmar'}
                              </small>
                              {!hasPrice(line.price) ? (
                                <small className='order-quote-text'>
                                  Precio por confirmar · Se enviará como cotización
                                </small>
                              ) : null}
                              {stockWarning(line) ? (
                                <small className='order-warning-text'>{stockWarning(line)}</small>
                              ) : (
                                <small className='order-stock'>{line.stock} disponibles</small>
                              )}
                            </td>
                            <td>
                              <input
                                type='number'
                                min='1'
                                max='100000'
                                step='1'
                                aria-label={`Cantidad de ${line.name}`}
                                value={line.quantity}
                                disabled={sending}
                                onChange={event => {
                                  changed()
                                  setLines(current =>
                                    current.map(item =>
                                      item.id === line.id
                                        ? {
                                            ...item,
                                            quantity: event.target.value === '' ? '' : Number(event.target.value)
                                          }
                                        : item
                                    )
                                  )
                                }}
                              />
                            </td>
                            <td>
                              {hasPrice(line.price) ? (
                                formatCurrency(line.price)
                              ) : (
                                <span className='order-tag quote'>Por cotizar</span>
                              )}
                            </td>
                            <td>{hasPrice(line.price) ? formatCurrency(line.price * line.quantity) : 'Pendiente'}</td>
                            <td>
                              <button
                                className='order-remove'
                                aria-label={`Eliminar ${line.name}`}
                                disabled={sending}
                                onClick={() => {
                                  changed()
                                  setLines(current => current.filter(item => item.id !== line.id))
                                }}
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        ))}
                        {Array.from({ length: Math.max(0, slots - lines.length) }, (_, index) => (
                          <tr className='order-blank-row' key={`empty-${index}`}>
                            <td>{String(lines.length + index + 1).padStart(2, '0')}</td>
                            <td>{index === 0 ? 'Busca un artículo arriba para agregarlo a tu pedido' : '—'}</td>
                            <td />
                            <td />
                            <td />
                            <td />
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {slots < 100 ? (
                    <button
                      className='order-more-lines'
                      onClick={() => setSlots(current => Math.min(100, Math.max(current, lines.length) + 10))}
                    >
                      ＋ Agregar 10 líneas
                    </button>
                  ) : null}
                </section>
              ) : step === 2 ? (
                <section className='order-card order-delivery-panel'>
                  <div className='order-section-title'>
                    <span className='order-step'>
                      <OrderFlowIcon name='delivery' />
                    </span>
                    <div>
                      <h2>Datos de entrega</h2>
                      <p>Confirma dónde y con quién coordinaremos tu solicitud.</p>
                    </div>
                  </div>
                  <form
                    id='order-delivery-form'
                    className='order-fields order-delivery-fields'
                    onSubmit={event => {
                      event.preventDefault()
                      goToStep(3)
                    }}
                  >
                    <label className='order-delivery-address'>
                      Dirección y ciudad de entrega
                      <textarea
                        rows='3'
                        minLength='5'
                        maxLength='500'
                        required
                        autoComplete='shipping street-address'
                        value={address}
                        disabled={sending}
                        onChange={event => {
                          changed()
                          setAddress(event.target.value)
                        }}
                        placeholder='Dirección, ciudad e indicaciones, o punto donde deseas recoger'
                      />
                    </label>
                    <label>
                      Persona de contacto
                      <input
                        minLength='2'
                        maxLength='120'
                        required
                        autoComplete='shipping name'
                        value={contactName}
                        disabled={sending}
                        onChange={event => {
                          changed()
                          setContactName(event.target.value)
                        }}
                        placeholder='Nombre de quien recibirá o coordinará la entrega'
                      />
                    </label>
                    <label>
                      Teléfono de contacto
                      <input
                        type='tel'
                        maxLength='30'
                        required
                        autoComplete='shipping tel'
                        value={contactPhone}
                        disabled={sending}
                        onChange={event => {
                          changed()
                          setContactPhone(event.target.value)
                        }}
                        placeholder='Ej. 300 123 4567'
                      />
                    </label>
                    <label className='order-delivery-address'>
                      Observaciones <span className='muted'>(opcional)</span>
                      <textarea
                        maxLength='2000'
                        rows='3'
                        value={note}
                        disabled={sending}
                        onChange={event => {
                          changed()
                          setNote(event.target.value)
                        }}
                        placeholder='Color, presentación, indicaciones de entrega…'
                      />
                    </label>
                  </form>
                  <p className='order-delivery-help'>
                    Tu vendedor confirmará la fecha y el costo de la entrega antes de gestionar el despacho.
                  </p>
                </section>
              ) : (
                <section className='order-card order-flow-review'>
                  <div className='order-review-title'>
                    <div>
                      <p className='eyebrow'>Última revisión</p>
                      <h2>{totals.kind === 'cotizacion' ? 'Revisa tu cotización' : 'Revisa tu pedido'}</h2>
                      <p>Confirma los artículos y los datos antes de enviar al vendedor.</p>
                    </div>
                    <button className='ghost-button' disabled={sending} onClick={() => goToStep(1)}>
                      Editar productos
                    </button>
                  </div>
                  {totals.missingPrices ? (
                    <div className='order-callout quote'>
                      <b>Esta solicitud se enviará como cotización.</b>
                      <p>
                        Hay {totals.missingPrices}{' '}
                        {totals.missingPrices === 1 ? 'artículo sin precio' : 'artículos sin precio'}. Tu vendedor
                        completará los valores para que puedas revisarlos y aceptarlos.
                      </p>
                    </div>
                  ) : null}
                  {shortages ? (
                    <div className='order-callout stock'>
                      <b>Hay artículos con disponibilidad por gestionar.</b>
                      <p>
                        Puedes enviar la solicitud. El vendedor revisará los faltantes y gestionará su solicitud al
                        proveedor.
                      </p>
                    </div>
                  ) : null}
                  <OrderDetail order={draftOrder} />
                  <button className='ghost-button' disabled={sending} onClick={() => goToStep(2)}>
                    Editar datos de entrega
                  </button>
                  <div className='order-seller-card'>
                    <span aria-hidden='true'>✉</span>
                    <div>
                      <b>{context?.sellerName || 'Tu equipo comercial'} recibirá tu solicitud</b>
                      <small>
                        {demo
                          ? 'Estás en una demostración: no se creará un pedido real ni se enviará correo.'
                          : 'Se registrará en el portal y se enviará un aviso por correo al vendedor.'}
                      </small>
                    </div>
                  </div>
                </section>
              )}
              <footer className='order-flow-footer'>
                {step > 1 ? (
                  <button
                    type='button'
                    className='secondary-button'
                    disabled={sending}
                    onClick={() => goToStep(step - 1)}
                  >
                    ← {step === 2 ? 'Volver a productos' : 'Volver a entrega'}
                  </button>
                ) : (
                  <span className='muted'>Agrega tus artículos para continuar.</span>
                )}
                {step === 1 ? (
                  <button
                    type='button'
                    className='primary-button'
                    disabled={!productsValid || sending}
                    onClick={() => goToStep(2)}
                  >
                    Continuar a entrega →
                  </button>
                ) : step === 2 ? (
                  <button type='submit' form='order-delivery-form' className='primary-button' disabled={sending}>
                    Revisar solicitud →
                  </button>
                ) : (
                  <button
                    type='button'
                    className='primary-button'
                    disabled={!productsValid || sending}
                    onClick={submit}
                  >
                    {sending
                      ? 'Enviando solicitud…'
                      : totals.kind === 'cotizacion'
                      ? 'Enviar cotización'
                      : 'Enviar pedido'}{' '}
                    →
                  </button>
                )}
              </footer>
              <p className='order-flow-footnote'>
                Sin cobro al enviar. La disponibilidad, los precios y la entrega se confirmarán en la revisión
                comercial.
              </p>
            </>
          )}
        </div>
      ) : (
        <section className='order-history'>
          {historyLoading ? (
            <div className='order-card order-empty'>Consultando tus pedidos…</div>
          ) : !orders.length ? (
            <div className='order-card order-empty'>
              <h2>Aquí empieza tu historial</h2>
              <p>Tus pedidos y cotizaciones aparecerán aquí.</p>
              <button className='primary-button' onClick={() => setTab('new')}>
                Crear mi primer pedido
              </button>
            </div>
          ) : (
            orders.map(order => (
              <article className='order-card' key={order.number}>
                <button
                  className='order-history-heading'
                  onClick={() => setOpenOrder(openOrder === order.number ? null : order.number)}
                  aria-expanded={openOrder === order.number}
                >
                  <span>
                    <strong>{order.number}</strong>
                    <small>
                      {formatDate(order.date)} · {order.lines.length} artículos
                    </small>
                  </span>
                  <span className={`order-tag ${order.kind === 'cotizacion' ? 'quote' : ''}`}>
                    {order.kind === 'cotizacion' ? 'Cotización' : 'Pedido'}
                  </span>
                  <span className='order-state'>{ORDER_STATES[order.state] || order.state}</span>
                  <strong>
                    {formatCurrency(order.subtotal)}
                    {order.missingPrices ? ' + pendientes' : ''}
                  </strong>
                  <span aria-hidden='true'>{openOrder === order.number ? '−' : '+'}</span>
                </button>
                {openOrder === order.number ? (
                  <div>
                    <OrderDetail order={order} />
                    {order.kind === 'cotizacion' && order.state === 'cotizada' ? (
                      acceptingQuote === order.number ? (
                        <div className='order-callout' role='status'>
                          <b>Confirma la aceptación de {order.number}</b>
                          <p>
                            Se creará un pedido por {formatCurrency(order.subtotal)}{' '}
                            {order.includesTax ? 'con IVA' : 'antes de IVA'}. Flete y entrega por confirmar.
                          </p>
                          <button className='primary-button' disabled={sending} onClick={() => acceptQuote(order)}>
                            {sending ? 'Registrando…' : 'Confirmar aceptación'}
                          </button>{' '}
                          <button className='ghost-button' disabled={sending} onClick={() => setAcceptingQuote(null)}>
                            Volver
                          </button>
                        </div>
                      ) : (
                        <button
                          className='primary-button'
                          disabled={sending}
                          onClick={() => setAcceptingQuote(order.number)}
                        >
                          Aceptar cotización y crear pedido
                        </button>
                      )
                    ) : null}
                    {order.convertedOrderId ? (
                      <p className='muted'>Cotización aceptada · Pedido PED-{order.convertedOrderId}</p>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ))
          )}
        </section>
      )}
    </PortalLayout>
  )
}
