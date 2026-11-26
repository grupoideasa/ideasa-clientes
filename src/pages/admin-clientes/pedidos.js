import SellerOrders from '../../components/SellerOrders'
import { getClientSession } from '../../lib/server/session'

export async function getServerSideProps({ req }) {
  const session = getClientSession(req)
  if (!session?.roles?.some(role => ['admin_clientes', 'vendedor_pedidos'].includes(role))) {
    return { redirect: { destination: '/clientes', permanent: false } }
  }
  return { props: { session } }
}

export default SellerOrders
