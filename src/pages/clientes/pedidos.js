import CustomerOrders from '../../components/CustomerOrders'
import { withClientSession } from '../../components/ProtectedPage'

export const getServerSideProps = withClientSession()
export default CustomerOrders
