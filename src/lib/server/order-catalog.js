import { hasuraRequest } from './hasura'
import { hasPrice } from '../orders'
import { companyName } from './client-data'
import { articleMatchRank, articleSearchKeys, articleSearchTerms, cleanArticleSearch } from '../order-search'

export function orderAccount(session, empresa) {
  if (!session?.roles?.includes('cliente')) throw new Error('Ingresa con una cuenta de cliente.')
  const account = (session.accounts || []).find(item => item.empresa === empresa)
  if (!account) throw new Error('La empresa no pertenece a tu cuenta.')

  return account
}

export async function orderContext(session, empresa) {
  const account = orderAccount(session, empresa)
  const data = await hasuraRequest(
    `query OrderContext($client: Int!, $company: String!) {
    CLIENTES(where: {CODCLIENTE: {_eq: $client}, EMPRESA: {_eq: $company}}, limit: 1) {
      CODCLIENTE EMPRESA CODVENDEDOR NOMBRECLIENTE NOMBRECOMERCIAL DIRECCION1 TELEFONO1 E_MAIL DESCATALOGADO
    }
    TARIFASCLIENTE(where: {CODCLIENTE: {_eq: $client}, EMPRESA: {_eq: $company}}, limit: 2) {
      IDTARIFAV DESCRIPCION
    }
  }`,
    { client: Number(account.codCliente), company: empresa }
  )
  const client = data.CLIENTES[0]
  if (!client || client.DESCATALOGADO === 'T') throw new Error('Esta cuenta no está activa para realizar pedidos.')
  if (data.TARIFASCLIENTE.length > 1)
    throw new Error('Tu cuenta tiene varias tarifas. Solicita a tu vendedor confirmar la tarifa aplicable.')
  // La tarifa 1 corresponde a PUBLICO en los datos de Hasura verificados.
  const tariffId = data.TARIFASCLIENTE[0]?.IDTARIFAV || 1
  const extra = await hasuraRequest(
    `query OrderSeller($seller: Int!, $tariff: Int!) {
    VENDEDORES(where: {CODVENDEDOR: {_eq: $seller}}, limit: 1) {
      CODVENDEDOR NOMVENDEDOR EMAIL ACTIVO DESCATALOGADO
    }
    TARIFAS(where: {IDTARIFAV: {_eq: $tariff}}, limit: 1) { IDTARIFAV CONIVA }
  }`,
    { seller: client.CODVENDEDOR || 0, tariff: tariffId }
  )
  const seller = extra.VENDEDORES[0]

  return {
    client,
    seller:
      seller && !['F', '0', 'N'].includes(String(seller.ACTIVO).toUpperCase()) && seller.DESCATALOGADO !== 'T'
        ? seller
        : null,
    empresa,
    companyName: companyName(empresa),
    tariffId,
    tariffName: data.TARIFASCLIENTE[0]?.DESCRIPCION || 'Público',
    includesTax: ['T', 'S', '1'].includes(String(extra.TARIFAS[0]?.CONIVA).toUpperCase())
  }
}

export function publicOrderContext(context) {
  return {
    empresa: context.empresa,
    companyName: context.companyName,
    tariffId: context.tariffId,
    tariffName: context.tariffName,
    includesTax: context.includesTax,
    sellerName: context.seller?.NOMVENDEDOR || 'Equipo comercial',
    address: context.client.DIRECCION1 || '',
    contactName: context.client.NOMBRECLIENTE || context.client.NOMBRECOMERCIAL || '',
    contactPhone: context.client.TELEFONO1 || ''
  }
}

export async function catalogProducts(
  context,
  { search = '', field = 'all', ids, limit = 30, includeTotal = false } = {}
) {
  const term = cleanArticleSearch(search)
  const columns = { reference: 'REFPROVEEDOR', barcode: 'CODBARRAS3', name: 'DESCRIPCION' }
  const keys = articleSearchKeys(field)
  const resultLimit = ids ? 100 : Math.min(300, Math.max(30, Math.trunc(Number(limit)) || 30))
  if (!ids && term.length < 2) return includeTotal ? { products: [], total: 0 } : []
  const variants = value => [...new Set([value, value.toUpperCase(), value.toLowerCase()])]
  const matches = (value, mode = 'contains') => ({
    _or: keys.flatMap(key =>
      variants(value).map(text => ({
        [columns[key]]: {
          [mode === 'exact' ? '_eq' : '_like']: mode === 'exact' ? text : mode === 'prefix' ? `${text}%` : `%${text}%`
        }
      }))
    )
  })
  const where = ids
    ? { CODARTICULO: { _in: ids } }
    : {
        CODARTICULO: { _gt: 0 },
        _and: articleSearchTerms(term).map(word => matches(word))
      }
  const fields = 'CODARTICULO REFPROVEEDOR CODBARRAS3 DESCRIPCION MARCA'
  const data = await hasuraRequest(
    ids
      ? `query OrderArticles($where: ARTICULOS_bool_exp!, $limit: Int!) {
      ARTICULOS(where: $where, limit: $limit, order_by: [{DESCRIPCION: asc}, {CODARTICULO: asc}]) { ${fields} }
    }`
      : `query OrderArticles($where: ARTICULOS_bool_exp!, $exact: ARTICULOS_bool_exp!, $prefix: ARTICULOS_bool_exp!, $limit: Int!) {
      exact: ARTICULOS(where: $exact, limit: $limit, order_by: [{DESCRIPCION: asc}, {CODARTICULO: asc}]) { ${fields} }
      prefix: ARTICULOS(where: $prefix, limit: $limit, order_by: [{DESCRIPCION: asc}, {CODARTICULO: asc}]) { ${fields} }
      ARTICULOS(where: $where, limit: $limit, order_by: [{DESCRIPCION: asc}, {CODARTICULO: asc}]) { ${fields} }
      ${includeTotal ? 'total: ARTICULOS_aggregate(where: $where) { aggregate { count } }' : ''}
    }`,
    {
      where,
      limit: resultLimit,
      ...(!ids
        ? {
            exact: { CODARTICULO: { _gt: 0 }, ...matches(term, 'exact') },
            prefix: { _and: [where, matches(term, 'prefix')] }
          }
        : {})
    }
  )
  const articles = [
    ...new Map(
      [...(data.exact || []), ...(data.prefix || []), ...data.ARTICULOS].map(article => [article.CODARTICULO, article])
    ).values()
  ]
    .sort((a, b) => {
      const product = row => ({ reference: row.REFPROVEEDOR, barcode: row.CODBARRAS3, name: row.DESCRIPCION })
      return (
        articleMatchRank(product(a), term, field) - articleMatchRank(product(b), term, field) ||
        String(a.DESCRIPCION || '').localeCompare(String(b.DESCRIPCION || ''), 'es') ||
        a.CODARTICULO - b.CODARTICULO
      )
    })
    .slice(0, resultLimit)
  const total = data.total?.aggregate?.count ?? articles.length
  if (!articles.length) return includeTotal ? { products: [], total } : []
  const values = await hasuraRequest(
    `query OrderPrices($ids: [Int!]!, $tariff: Int!, $company: String!) {
    PRECIOSVENTA(where: {CODARTICULO: {_in: $ids}, IDTARIFAV: {_eq: $tariff}, _or: [{DESCATALOGADO: {_eq: false}}, {DESCATALOGADO: {_is_null: true}}]}) {
      CODARTICULO PBRUTO CODMONEDA
    }
    STOCKS(where: {CODARTICULO: {_in: $ids}, EMPRESA: {_eq: $company}}) {
      CODARTICULO STOCK CODALMACEN
    }
  }`,
    { ids: articles.map(item => item.CODARTICULO), tariff: context.tariffId, company: context.empresa }
  )

  const products = articles.map(article => {
    const price = values.PRECIOSVENTA.find(item => item.CODARTICULO === article.CODARTICULO)
    const stocks = values.STOCKS.filter(item => item.CODARTICULO === article.CODARTICULO)

    return {
      id: article.CODARTICULO,
      reference: article.REFPROVEEDOR || String(article.CODARTICULO),
      barcode: article.CODBARRAS3 || '',
      name: article.DESCRIPCION || 'Artículo sin descripción',
      brand: article.MARCA || '',
      price:
        hasPrice(price?.PBRUTO) && (!price.CODMONEDA || price.CODMONEDA === 1)
          ? Math.round(price.PBRUTO * 100) / 100
          : null,
      stock: stocks.some(item => item.STOCK !== null)
        ? Math.max(
            0,
            stocks.reduce((sum, item) => sum + Number(item.STOCK || 0), 0)
          )
        : null
    }
  })
  return includeTotal ? { products, total } : products
}
