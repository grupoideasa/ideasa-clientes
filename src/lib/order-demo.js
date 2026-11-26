export const demoSession = {
  nombre: 'Comercializadora de ejemplo',
  documento: 'DEMO',
  roles: ['cliente'],
  accounts: [
    { empresa: '002', codCliente: 0, empresaNombre: 'Pinturas Idea' },
    { empresa: '003', codCliente: 0, empresaNombre: 'Pinturas Industriales' }
  ]
}

export const demoContext = {
  empresa: '002',
  companyName: 'Pinturas Idea',
  tariffId: 2,
  tariffName: 'Cliente preferencial',
  includesTax: false,
  sellerName: 'Andrea · Equipo comercial',
  address: 'Calle 30 # 45-20, Medellín'
}

export const demoProducts = [
  {
    id: 101,
    reference: 'VIN-001',
    barcode: '770123400001',
    name: 'Vinilo tipo 1 blanco · Galón',
    brand: 'Pintuco',
    price: 84900,
    stock: 24
  },
  {
    id: 102,
    reference: 'ESM-024',
    barcode: '770123400024',
    name: 'Esmalte brillante azul · Galón',
    brand: 'Pintuco',
    price: 112500,
    stock: 3
  },
  {
    id: 103,
    reference: 'IMP-010',
    barcode: '770123400010',
    name: 'Impermeabilizante para terrazas · Cuñete',
    brand: 'Pintuco',
    price: 289900,
    stock: 0
  },
  {
    id: 104,
    reference: 'ESP-045',
    barcode: '770123400045',
    name: 'Recubrimiento industrial especial · Galón',
    brand: 'Industrial',
    price: null,
    stock: 0
  },
  {
    id: 105,
    reference: 'ROD-009',
    barcode: '770123400009',
    name: 'Rodillo profesional 9 pulgadas',
    brand: 'Atlas',
    price: 24900,
    stock: 48
  },
  {
    id: 106,
    reference: 'SEL-020',
    barcode: '770123400020',
    name: 'Sellador para paredes · Galón',
    brand: 'Pintuco',
    price: 67900,
    stock: 12
  }
]

export function demoOrder() {
  return {
    id: 1001,
    number: 'COT-DEMO-1001',
    kind: 'cotizacion',
    state: 'recibido',
    version: 1,
    date: '2026-10-29T15:00:00',
    clientName: demoSession.nombre,
    empresa: '002',
    sellerName: demoContext.sellerName,
    tariffName: demoContext.tariffName,
    includesTax: false,
    address: demoContext.address,
    note: 'Por favor confirmar entrega y disponibilidad.',
    sellerNote: '',
    notification: 'simulado',
    lines: [
      { ...demoProducts[0], quantity: 2 },
      { ...demoProducts[3], quantity: 1 }
    ],
    subtotal: 169800,
    missingPrices: 1
  }
}

export function readDemoOrders() {
  try {
    const saved = JSON.parse(sessionStorage.getItem('ideasa_orders_demo_v1') || 'null')
    return Array.isArray(saved) ? saved : [demoOrder()]
  } catch {
    return [demoOrder()]
  }
}

export function writeDemoOrders(orders) {
  try {
    sessionStorage.setItem('ideasa_orders_demo_v1', JSON.stringify(orders))
  } catch {
    /* La demostración funciona también sin almacenamiento. */
  }
}
