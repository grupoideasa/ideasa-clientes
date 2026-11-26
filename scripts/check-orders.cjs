/* node --experimental-vm-modules --use-system-ca scripts/check-orders.cjs [--live]
 * Las escrituras y el correo siempre se simulan. --live valida GraphQL con
 * @skip(if: true) y hace únicamente consultas al Hasura configurado.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
require('@next/env').loadEnvConfig(process.cwd())

const live = process.argv.includes('--live')
const documents = []
const store = { PEDIDOS: [], COTIZACIONES: [] }
const customer = {
  CODCLIENTE: 123,
  EMPRESA: '002',
  CODVENDEDOR: 7,
  NOMBRECLIENTE: 'Prueba',
  DIRECCION1: 'Dirección de ejemplo',
  TELEFONO1: '3001234567'
}
let tariffRows = [{ IDTARIFAV: 2, DESCRIPCION: 'Preferencial' }]
let emailCount = 0
let lastOrderEmail = null
let idCounter = 100
const session = { documento: 'TEST', roles: ['cliente'], accounts: [{ empresa: '002', codCliente: 123 }] }
const staff = { roles: ['vendedor_pedidos'], codVendedor: 7 }
const articles = [
  { CODARTICULO: 1, REFPROVEEDOR: 'A', CODBARRAS3: '770001', DESCRIPCION: 'Pintura' },
  { CODARTICULO: 2, REFPROVEEDOR: 'B', CODBARRAS3: '770002', DESCRIPCION: 'Especial' }
]
let catalogRows = articles

function matches(row, where) {
  return Object.entries(where || {}).every(([key, value]) => {
    if (key === '_and') return value.every(item => matches(row, item))
    if (key === '_or') return value.some(item => matches(row, item))
    if (key === 'PEDIDO' || key === 'COTIZACIONE') return true
    if ('_eq' in value) return row[key] === value._eq
    if ('_like' in value)
      return new RegExp(
        value._like
          .split('%')
          .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*') + '$',
        'i'
      ).test(row[key] || '')
    return true
  })
}

async function fakeHasura(query, variables = {}) {
  documents.push({ query, variables: structuredClone(variables) })
  if (query.includes('query OrderContext')) return { CLIENTES: [customer], TARIFASCLIENTE: tariffRows }
  if (query.includes('query OrderSeller'))
    return {
      VENDEDORES: [{ CODVENDEDOR: 7, NOMVENDEDOR: 'Vendedor', EMAIL: 'seller@example.test', ACTIVO: 'T' }],
      TARIFAS: [{ IDTARIFAV: 2, CONIVA: 'F' }]
    }
  if (query.includes('query OrderArticles'))
    return {
      ARTICULOS: catalogRows
        .filter(
          item =>
            (!variables.where.CODARTICULO?._in || variables.where.CODARTICULO._in.includes(item.CODARTICULO)) &&
            matches(item, variables.where)
        )
        .sort((a, b) => a.DESCRIPCION.localeCompare(b.DESCRIPCION))
        .slice(0, variables.limit),
      exact: variables.exact
        ? catalogRows.filter(item => matches(item, variables.exact)).slice(0, variables.limit)
        : [],
      prefix: variables.prefix
        ? catalogRows.filter(item => matches(item, variables.prefix)).slice(0, variables.limit)
        : [],
      total: { aggregate: { count: catalogRows.filter(item => matches(item, variables.where)).length } }
    }
  if (query.includes('query OrderPrices'))
    return {
      PRECIOSVENTA: [{ CODARTICULO: 1, PBRUTO: 100.25, CODMONEDA: 1 }],
      STOCKS: [
        { CODARTICULO: 1, STOCK: 2 },
        { CODARTICULO: 2, STOCK: 0 }
      ]
    }
  if (query.includes('query PortalOrders')) {
    const table = query.includes('COTIZACIONES(where') ? 'COTIZACIONES' : 'PEDIDOS'
    return { [table]: structuredClone(store[table].filter(row => matches(row, variables.where))) }
  }
  if (query.includes('mutation CreatePortalOrder') || query.includes('mutation AcceptPortalQuotation')) {
    const table = query.includes('insert_COTIZACIONES_one') ? 'COTIZACIONES' : 'PEDIDOS'
    const idField = table === 'PEDIDOS' ? 'IDPEDIDO' : 'IDCOTIZACION'
    const relation = table === 'PEDIDOS' ? 'PRODUCTOSPEDIDOs' : 'PRODUCTOSCOTIZACIONs'
    const row = { ...variables.object, [idField]: ++idCounter, [relation]: [] }
    store[table].push(row)
    return { [`insert_${table}_one`]: { [idField]: row[idField] } }
  }
  if (query.includes('mutation SavePortalOrderLines') || query.includes('mutation CompleteAcceptedQuotation')) {
    const quote = query.includes('insert_PRODUCTOSCOTIZACION(')
    const table = quote ? 'COTIZACIONES' : 'PEDIDOS'
    const row = store[table].find(item => item[quote ? 'IDCOTIZACION' : 'IDPEDIDO'] === variables.id)
    row[quote ? 'PRODUCTOSCOTIZACIONs' : 'PRODUCTOSPEDIDOs'] = variables.objects.map((item, index) => ({
      ...item,
      [quote ? 'IDPRODUCTOSCOTIZACION' : 'IDPRODUCTOSPEDIDO']: index + 1,
      ARTICULO: articles.find(article => article.CODARTICULO === item.CODARTICULO)
    }))
    Object.assign(row, variables.set || variables.header)
    if (variables.quoteId)
      Object.assign(
        store.COTIZACIONES.find(item => item.IDCOTIZACION === variables.quoteId),
        variables.quote
      )
    return {}
  }
  if (query.includes('query OrderNotificationHeader')) {
    const table = query.includes('COTIZACIONES(') ? 'COTIZACIONES' : 'PEDIDOS'
    return {
      [table]: store[table]
        .filter(item => (item.IDPEDIDO || item.IDCOTIZACION) === variables.id)
        .map(item => ({ OBSERVACIONES: item.OBSERVACIONES }))
    }
  }
  if (query.includes('mutation OrderMetadata')) {
    const table = query.includes('update_COTIZACIONES') ? 'COTIZACIONES' : 'PEDIDOS'
    Object.assign(
      store[table].find(item => (item.IDPEDIDO || item.IDCOTIZACION) === variables.id),
      variables.set
    )
    return { [`update_${table}`]: { affected_rows: 1 } }
  }
  if (query.includes('mutation ReviewPortalOrder')) {
    const quote = query.includes('update_COTIZACIONES')
    const table = quote ? 'COTIZACIONES' : 'PEDIDOS'
    const row = store[table].find(item => (item.IDPEDIDO || item.IDCOTIZACION) === variables.id)
    const result = {}
    for (let i = 0; variables[`set${i}`]; i++) {
      const line = row[quote ? 'PRODUCTOSCOTIZACIONs' : 'PRODUCTOSPEDIDOs'][i]
      Object.assign(line, variables[`set${i}`])
      result[`line${i}`] = { affected_rows: 1 }
    }
    Object.assign(row, variables.header)
    result[`update_${table}`] = { affected_rows: 1 }
    return result
  }
  throw new Error('Consulta no cubierta por la prueba: ' + query.slice(0, 100))
}

let implementation = fakeHasura

const context = vm.createContext({ console, process, Buffer, URL, fetch, setTimeout, clearTimeout, structuredClone })
const cache = new Map()
async function load(file) {
  file = path.resolve(file)
  if (!file.endsWith('.js')) file += '.js'
  if (cache.has(file)) return cache.get(file)
  let module
  if (file.endsWith(path.join('server', 'hasura.js'))) {
    module = new vm.SyntheticModule(
      ['hasuraRequest'],
      function () {
        this.setExport('hasuraRequest', (...args) => implementation(...args))
      },
      { context }
    )
  } else if (file.endsWith(path.join('server', 'mail.js'))) {
    module = new vm.SyntheticModule(
      ['sendOrderEmail'],
      function () {
        this.setExport('sendOrderEmail', async details => {
          emailCount++
          lastOrderEmail = details
          return { accepted: ['seller@example.test'] }
        })
      },
      { context }
    )
  } else {
    module = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { context, identifier: file })
  }
  cache.set(file, module)
  await module.link(async (specifier, ref) => {
    if (specifier === 'crypto') {
      const synthetic = new vm.SyntheticModule(
        ['default'],
        function () {
          this.setExport('default', crypto)
        },
        { context }
      )
      await synthetic.link(() => {})
      return synthetic
    }
    return load(path.resolve(path.dirname(ref.identifier), specifier))
  })
  return module
}

async function main() {
  const module = await load('src/lib/server/customer-orders.js')
  await module.evaluate()
  const service = module.namespace
  const coreModule = await load('src/lib/orders.js')
  await coreModule.evaluate()
  const core = coreModule.namespace
  const delivery = core.validateOrderDelivery({
    address: ' Calle de ejemplo 123, Medellín ',
    contactName: ' Persona de prueba ',
    contactPhone: ' 300 765 4321 '
  })
  assert.equal(delivery.address, 'Calle de ejemplo 123, Medellín')
  assert.equal(delivery.contactName, 'Persona de prueba')
  for (const contactPhone of ['', '123', 'abcdefgh', '1234567890123456'])
    assert.throws(() => core.validateOrderDelivery({ ...delivery, contactPhone }))
  assert.throws(() => core.validateOrderDelivery({ ...delivery, address: '' }))
  assert.throws(() => core.validateOrderDelivery({ ...delivery, contactName: 'X' }))
  const catalogModule = await load('src/lib/server/order-catalog.js')
  await catalogModule.evaluate()
  const catalog = catalogModule.namespace
  const searchModule = await load('src/lib/order-search.js')
  await searchModule.evaluate()
  const search = searchModule.namespace
  const searchContext = { empresa: '002', tariffId: 2 }
  catalogRows = [
    { CODARTICULO: 1, REFPROVEEDOR: 'REF-001', CODBARRAS3: '00770001', DESCRIPCION: 'PINTURA BLANCA GALON' },
    ...Array.from({ length: 32 }, (_, i) => ({
      CODARTICULO: i + 10,
      REFPROVEEDOR: 'X-00770001-' + i,
      CODBARRAS3: '',
      DESCRIPCION: 'AAA ' + i
    }))
  ]
  assert.equal((await catalog.catalogProducts(searchContext, { search: '00770001', field: 'barcode' }))[0].id, 1)
  assert.equal((await catalog.catalogProducts(searchContext, { search: 'ref-001', field: 'reference' }))[0].id, 1)
  assert.equal((await catalog.catalogProducts(searchContext, { search: 'galon pintura', field: 'name' }))[0].id, 1)
  assert.equal((await catalog.catalogProducts(searchContext, { search: '00770001', field: 'name' })).length, 0)
  assert.equal((await catalog.catalogProducts(searchContext, { search: '00770001' }))[0].id, 1)
  const firstPage = await catalog.catalogProducts(searchContext, { search: '00770001', includeTotal: true })
  assert.equal(firstPage.products.length, 30)
  assert.equal(firstPage.total, 33)
  const expanded = await catalog.catalogProducts(searchContext, { search: '00770001', includeTotal: true, limit: 60 })
  assert.equal(expanded.products.length, 33)
  assert.equal(new Set(expanded.products.map(product => product.id)).size, 33)
  await assert.rejects(catalog.catalogProducts(searchContext, { search: 'xx', field: 'unknown' }), /Tipo de búsqueda/)
  assert.equal((await catalog.catalogProducts(searchContext, { search: '%%%__' })).length, 0)
  assert.equal(
    search.searchDemoArticles(
      [{ id: 1, reference: 'A', barcode: '00770001', name: 'Pintura blanca galón' }],
      'blanca pintura',
      'name'
    ).length,
    1
  )
  assert.equal(search.articleMatchRank({ barcode: '00770001' }, '00770001', 'barcode'), 0)
  assert.equal(
    search.searchDemoArticles(
      [
        { id: 1, name: 'G. VINILTEX BLANCO' },
        { id: 2, name: 'B. VINILTEX CHAMPAG.' }
      ],
      'G. VINILTEX',
      'name'
    ).length,
    1
  )
  catalogRows = articles
  console.log(
    'OK: filtros por referencia/barras 3/nombre, palabras sin orden y prioridad exacta fuera de los primeros 30 resultados.'
  )
  assert.equal(core.orderTotals([{ quantity: 3, price: 0.1 }]).subtotal, 0.3)
  assert.equal(core.orderTotals([{ quantity: 1, price: 0 }]).kind, 'cotizacion')
  for (const quantity of [0, -1, 1.5, Infinity, 100001])
    assert.throws(() => core.validateOrderLines([{ id: 1, quantity }]))
  assert.throws(() =>
    core.validateOrderLines([
      { id: 1, quantity: 1 },
      { id: 1, quantity: 1 }
    ])
  )
  assert.throws(() => catalog.orderAccount(session, '003'))
  tariffRows = []
  assert.equal((await catalog.orderContext(session, '002')).tariffId, 1)
  tariffRows = [{ IDTARIFAV: 2, DESCRIPCION: 'Preferencial' }]
  const body = {
    empresa: '002',
    requestId: crypto.randomUUID(),
    lines: [{ id: 1, quantity: 10, price: 100.25 }],
    ...delivery
  }
  await assert.rejects(
    service.createOrder(session, { ...body, requestId: crypto.randomUUID(), contactPhone: '123' }),
    /teléfono/
  )
  assert.equal(store.PEDIDOS.length, 0)
  const [a, b] = await Promise.all([service.createOrder(session, body), service.createOrder(session, body)])
  assert.equal(a.order.number, b.order.number)
  assert.equal(store.PEDIDOS.length, 1)
  assert.equal(a.order.state, 'recibido')
  assert.equal(a.order.address, delivery.address)
  assert.equal(a.order.contactName, delivery.contactName)
  assert.equal(a.order.contactPhone, delivery.contactPhone)
  assert.equal(lastOrderEmail.contactPhone, delivery.contactPhone)
  assert.equal(a.order.lines[0].quantity, 10)
  assert.match(core.stockWarning(a.order.lines[0]), /8 unidades/)
  assert.equal(emailCount, 1)
  await service.createOrder(session, body)
  assert.equal(emailCount, 1)
  const changed = await service.createOrder(session, {
    ...body,
    requestId: crypto.randomUUID(),
    lines: [{ id: 1, quantity: 1, price: 1 }]
  })
  assert.equal(changed.reviewRequired, true)
  assert.equal(store.PEDIDOS.length, 1)
  const quote = await service.createOrder(session, {
    ...body,
    requestId: crypto.randomUUID(),
    lines: [{ id: 2, quantity: 2, price: null }]
  })
  assert.equal(quote.order.kind, 'cotizacion')
  assert.equal(quote.order.lines[0].price, null)
  assert.equal((await service.listOrders({ roles: ['vendedor_pedidos'], codVendedor: 8 }, { staff: true })).length, 0)
  assert.equal(
    (await service.listOrders({ roles: ['cliente'], accounts: [{ codCliente: 123, empresa: '003' }] })).length,
    0
  )
  await assert.rejects(
    service.reviewOrder(staff, {
      id: quote.order.id,
      kind: 'cotizacion',
      version: 1,
      state: 'cotizada',
      lines: quote.order.lines
    }),
    /Completa todos/
  )
  const priced = await service.reviewOrder(staff, {
    id: quote.order.id,
    kind: 'cotizacion',
    version: 1,
    state: 'cotizada',
    lines: [{ ...quote.order.lines[0], price: 55, quantity: 3 }],
    sellerNote: 'Entrega por confirmar'
  })
  assert.equal(priced.kind, 'cotizacion')
  assert.equal(priced.state, 'cotizada')
  assert.equal(priced.subtotal, 165)
  await assert.rejects(service.reviewOrder(staff, { id: priced.id, kind: 'cotizacion', version: 1 }), /Recarga/)
  const accepted = await service.acceptQuotation(session, { id: priced.id, version: priced.version })
  assert.equal(accepted.kind, 'pedido')
  assert.equal(accepted.subtotal, 165)
  const acceptedAgain = await service.acceptQuotation(session, { id: priced.id, version: priced.version })
  assert.equal(accepted.id, acceptedAgain.id)
  assert.equal(store.PEDIDOS.length, 2)
  console.log(
    'OK: tarifas, redondeo, validación, faltantes, cotizaciones, revisión, aceptación, permisos, reintentos y correo simulado.'
  )

  if (live) {
    const realHasura = async (query, variables = {}) => {
      const result = await fetch(process.env.HASURA_GRAPHQL_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.HASURA_ADMIN_SECRET },
        body: JSON.stringify({ query, variables })
      }).then(res => res.json())
      assert.ok(!result.errors, JSON.stringify(result.errors))
      return result.data
    }
    const unique = [...new Map(documents.map(item => [item.query, item])).values()]
    for (const doc of unique) {
      // Valida contra el esquema sin ejecutar ninguna escritura.
      const query = doc.query.trim().startsWith('mutation')
        ? doc.query.replace(/((?:insert|update)_\w+\([^]*?\))\s*\{/g, '$1 @skip(if: true) {')
        : doc.query
      await realHasura(query, doc.variables)
    }
    console.log(
      `OK: ${unique.length} operaciones GraphQL validadas contra Hasura; mutaciones omitidas, sin escrituras ni correos reales.`
    )
    implementation = realHasura
    const sample = await realHasura(
      '{ CLIENTES(limit: 1, where: {EMPRESA: {_eq: "002"}, DESCATALOGADO: {_neq: "T"}}) { CODCLIENTE EMPRESA } }'
    )
    assert.ok(sample.CLIENTES.length, 'Se necesita una cuenta activa para comprobar el catálogo.')
    const account = sample.CLIENTES[0]
    const liveContext = await catalog.orderContext(
      { roles: ['cliente'], accounts: [{ codCliente: account.CODCLIENTE, empresa: account.EMPRESA }] },
      account.EMPRESA
    )
    const products = await catalog.catalogProducts(liveContext, { search: 'pintu' })
    assert.ok(products.length > 0, 'La búsqueda real no devolvió productos.')
    assert.ok(products.every(product => product.id > 0 && (product.price === null || product.price > 0)))
    for (const field of ['reference', 'barcode']) {
      const product = products.find(item => item[field]?.length >= 2)
      assert.ok(product, `No hay un ejemplo de ${field} para probar.`)
      const results = await catalog.catalogProducts(liveContext, { search: product[field], field })
      assert.ok(
        results.some(item => item[field] === product[field]),
        `No se encontró la coincidencia real por ${field}.`
      )
    }
    const nameWords = products[0].name.trim().split(/\s+/).reverse().join(' ')
    assert.ok(
      (await catalog.catalogProducts(liveContext, { search: nameWords, field: 'name' })).length > 0,
      'No se encontró el nombre con palabras en otro orden.'
    )
    console.log('OK: búsqueda real por referencia, barras 3 y nombre con palabras invertidas.')
    const barcodeExample = await catalog.catalogProducts(liveContext, {
      search: '031501',
      field: 'barcode',
      includeTotal: true
    })
    assert.ok(
      barcodeExample.products.some(
        product => product.id === 8728 && product.barcode === '031501' && product.name === 'G. VINILTEX BLANCO 1501'
      )
    )
    const viniltex = await catalog.catalogProducts(liveContext, {
      search: 'G. VINILTEX',
      field: 'name',
      includeTotal: true
    })
    assert.equal(viniltex.total, 194)
    assert.ok(viniltex.products[0].name.startsWith('G. VINILTEX'))
    assert.equal(viniltex.products.length, 30)
    const moreViniltex = await catalog.catalogProducts(liveContext, {
      search: 'G. VINILTEX',
      field: 'name',
      includeTotal: true,
      limit: 60
    })
    assert.equal(moreViniltex.products.length, 60)
    assert.equal(new Set(moreViniltex.products.map(product => product.id)).size, 60)
    console.log(
      `OK: 031501 → G. VINILTEX BLANCO 1501; G. VINILTEX → ${viniltex.total} resultados, ampliados de 30 a 60 sin duplicados.`
    )
    console.log(
      `OK: catálogo real con ${products.length} artículos, tarifa resuelta y existencias de la empresa; sin mostrar datos del cliente.`
    )
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
