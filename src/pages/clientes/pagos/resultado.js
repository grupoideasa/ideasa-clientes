import Link from 'next/link'
import { useRouter } from 'next/router'
import { useState } from 'react'
import { apiFetch } from '../../../lib/client/api'

import PageHeader from '../../../components/PageHeader'
import PortalLayout from '../../../components/PortalLayout'
import { withClientSession } from '../../../components/ProtectedPage'

export const getServerSideProps = withClientSession()

export default function ResultadoPagoPage({ session }) {
  const router = useRouter()
  const { provider, reference, status, id } = router.query
  const [boldMessage, setBoldMessage] = useState('')
  const [checking, setChecking] = useState(false)
  async function checkBold() {
    setChecking(true)
    try {
      setBoldMessage(
        (
          await apiFetch('/api/payments/bold-test-status', {
            method: 'POST',
            body: JSON.stringify({ orderId: router.query.orderId })
          })
        ).message
      )
    } catch (error) {
      setBoldMessage(error.message)
    } finally {
      setChecking(false)
    }
  }

  return (
    <PortalLayout title='Resultado de pago' session={session}>
      <PageHeader
        eyebrow='Resultado visual'
        title={provider === 'bold_test' ? 'Resultado de prueba Bold' : 'Estamos verificando tu pago'}
        description={provider === 'bold_test' ? 'Consulta del entorno de pruebas. No representa un pago aplicado a cartera real.' : 'La confirmación contable depende del webhook de la pasarela. Esta pantalla solo muestra el regreso del checkout.'}
      />
      <section className='panel result-panel'>
        {provider === 'bold_test' ? (
          <div>
            <p>Prueba Bold: no se aplica a cartera real.</p>
            <button className='primary-button' disabled={checking} onClick={checkBold}>
              {checking ? 'Consultando...' : 'Consultar prueba en Bold'}
            </button>
            <p role='status'>{boldMessage}</p>
          </div>
        ) : null}
        <dl className='detail-list'>
          <dt>Pasarela</dt>
          <dd>{provider || '-'}</dd>
          <dt>Referencia</dt>
          <dd>{reference || '-'}</dd>
          <dt>Estado informado</dt>
          <dd>{status || 'pendiente de webhook'}</dd>
          <dt>ID transacción</dt>
          <dd>{id || '-'}</dd>
        </dl>
        <div className='button-row'>
          <Link className='primary-button' href='/clientes/pagos'>
            Ver mis pagos
          </Link>
          <Link className='secondary-button' href='/clientes/facturas'>
            Volver a facturas
          </Link>
        </div>
      </section>
    </PortalLayout>
  )
}
