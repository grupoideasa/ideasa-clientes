import { formatCurrency } from '../lib/format'

export const ORDER_FLOW_STEPS = ['Productos', 'Entrega', 'Revisar y enviar', 'Solicitud recibida']

export function OrderFlowIcon({ name, ...props }) {
  const paths = {
    products: (
      <>
        <path d='M3 4h3l2 12h11l2-8H7' />
        <circle cx='10' cy='20' r='1' />
        <circle cx='18' cy='20' r='1' />
        <path d='m11 5 2 2 4-4' />
      </>
    ),
    delivery: (
      <>
        <rect x='5' y='3' width='14' height='19' rx='2' />
        <path d='M9 8h6M9 12h6M9 16h3' />
      </>
    ),
    review: (
      <>
        <rect x='4' y='3' width='16' height='19' rx='2' />
        <path d='m8 8 1 1 2-2m-3 7 1 1 2-2m3-5h2m-2 6h2' />
      </>
    ),
    received: (
      <>
        <path d='M7 3h10l3 3v15H4V6Z' />
        <path d='m8 13 3 3 5-6M9 3v4h6V3' />
      </>
    ),
    search: (
      <>
        <circle cx='10' cy='10' r='6' />
        <path d='m15 15 5 5' />
      </>
    )
  }
  return (
    <svg
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.5'
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
      {...props}
    >
      {paths[name] || paths.products}
    </svg>
  )
}

export function OrderFlowSteps({ current, furthest, submitted, busy, onChange }) {
  return (
    <nav className='order-flow-steps' aria-label='Pasos de tu solicitud'>
      <ol>
        {ORDER_FLOW_STEPS.map((label, index) => {
          const number = index + 1
          return (
            <li key={label} className={`${current === number ? 'active' : ''} ${current > number ? 'complete' : ''}`}>
              <button
                type='button'
                aria-current={current === number ? 'step' : undefined}
                disabled={busy || (submitted ? number !== 4 : number === 4 || number > furthest)}
                onClick={() => onChange(number)}
              >
                <span className='order-flow-step-icon'>
                  <OrderFlowIcon name={['products', 'delivery', 'review', 'received'][index]} />
                  {current > number ? <span className='order-flow-check'>✓</span> : null}
                </span>
                <span className='order-flow-step-label'>
                  <small>Paso {number}</small>
                  <strong>{label}</strong>
                </span>
              </button>
              {number < 4 ? (
                <span className='order-flow-arrow' aria-hidden='true'>
                  ›
                </span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export function OrderFlowSummary({ lines, totals, context, shortages }) {
  return (
    <section className='order-flow-summary' aria-label='Resumen de tu solicitud'>
      <div>
        <small>Tu solicitud</small>
        <strong>{totals.kind === 'cotizacion' ? 'Cotización' : 'Pedido'}</strong>
      </div>
      <div>
        <small>Artículos</small>
        <strong>{lines.length}</strong>
      </div>
      <div>
        <small>Unidades</small>
        <strong>{lines.reduce((sum, line) => sum + Number(line.quantity), 0)}</strong>
      </div>
      <div className='order-flow-summary-total'>
        <small>{totals.missingPrices ? 'Subtotal provisional' : 'Subtotal'}</small>
        <strong>{formatCurrency(totals.subtotal)}</strong>
        <small>{context?.includesTax ? 'Precios con IVA' : 'Valores antes de IVA'} · Flete por confirmar</small>
      </div>
      {totals.missingPrices ? <span className='order-tag quote'>{totals.missingPrices} por cotizar</span> : null}
      {shortages ? <span className='order-tag stock'>{shortages} con faltantes</span> : null}
    </section>
  )
}

export function OrderReceived({ order, demo, onHistory, onNew, children }) {
  return (
    <section className='order-card order-received' aria-labelledby='order-received-title'>
      <div className='order-received-icon'>
        <OrderFlowIcon name='received' />
      </div>
      <p className='eyebrow'>Solicitud recibida</p>
      <h2 id='order-received-title'>
        Tu {order.kind === 'cotizacion' ? 'cotización' : 'pedido'} ya está en camino a revisión.
      </h2>
      <p>Guarda este número para consultar el avance de tu solicitud.</p>
      <strong className='order-received-number'>{order.number}</strong>
      <div className='order-received-next'>
        <b>¿Qué sigue?</b>
        <p>
          {order.sellerName || 'Tu equipo comercial'} revisará{' '}
          {order.kind === 'cotizacion'
            ? 'los precios pendientes, la disponibilidad y las condiciones de entrega'
            : 'la disponibilidad y las condiciones de entrega'}{' '}
          contigo.
        </p>
        <small>
          {demo
            ? 'Demostración: el registro y el aviso por correo son simulados.'
            : order.notification === 'enviado'
            ? 'El aviso por correo fue enviado a tu vendedor.'
            : 'Tu solicitud está registrada. El aviso por correo al vendedor está pendiente.'}
        </small>
      </div>
      <div className='order-received-actions'>
        <button className='primary-button' onClick={onHistory}>
          Ver mi solicitud
        </button>
        <button className='secondary-button' onClick={onNew}>
          Crear otra solicitud
        </button>
      </div>
      <details className='order-received-detail'>
        <summary>Ver detalle de lo enviado</summary>
        {children}
      </details>
    </section>
  )
}
