import CustomerOrders from '../../components/CustomerOrders'
import { demoSession } from '../../lib/order-demo'

export async function getServerSideProps() {
  return process.env.NODE_ENV === 'production' ? { notFound: true } : { props: {} }
}

export default function OrderPreview() {
  return <CustomerOrders session={demoSession} demo liveCatalog />
}
