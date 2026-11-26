import SellerOrders from '../../components/SellerOrders'

export async function getServerSideProps() {
  return process.env.NODE_ENV === 'production' ? { notFound: true } : { props: {} }
}

export default function SellerPreview() {
  return (
    <SellerOrders
      session={{ nombre: 'Andrea · Equipo comercial', email: 'vendedor@ejemplo.test', roles: ['vendedor_pedidos'] }}
      demo
    />
  )
}
