import { MANUAL_STATES, manualAmount, manualDate } from '../lib/manual-payments'

export default function ManualPaymentDetails({ payment }) {
  return (
    <>
      <dl className='manual-facts'>
        <div>
          <dt>Empresa</dt>
          <dd>
            {payment.summary.companyName} ({payment.empresa})
          </dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{manualAmount(payment.total_centavos)}</dd>
        </div>
        <div>
          <dt>Referencia</dt>
          <dd>{payment.referencia}</dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd>
            <span className='status-pill'>{MANUAL_STATES[payment.estado]}</span>
          </dd>
        </div>
      </dl>
      <div className='table-surface manual-invoices'>
        <table className='manual-responsive-table'>
          <thead>
            <tr>
              <th>Factura</th>
              <th>Empresa</th>
              <th className='right'>Valor</th>
            </tr>
          </thead>
          <tbody>
            {payment.summary.invoices.map(invoice => (
              <tr key={`${invoice.serie}:${invoice.numero}`}>
                <td data-label='Factura'>
                  {invoice.serie} {invoice.numero}
                </td>
                <td data-label='Empresa'>{invoice.empresa}</td>
                <td data-label='Valor' className='right'>
                  {manualAmount(invoice.importe_centavos)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payment.summary.proofs.length ? (
        <section className='manual-section'>
          <h2>Comprobantes recibidos</h2>
          <ul className='manual-proof-list'>
            {payment.summary.proofs.map(proof => (
              <li key={proof.id}>
                <a className='table-action-link' href={`/api/payments/manual-proof/${payment.id}?proof=${proof.id}`}>
                  {proof.name}
                </a>
                <span>
                  {manualDate(proof.at)} · {Math.ceil(proof.size / 1024)} KB
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {payment.summary.reviewNote ? <p className='notice'>{payment.summary.reviewNote}</p> : null}
    </>
  )
}
