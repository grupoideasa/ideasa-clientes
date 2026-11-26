export const ORDER_SEARCH_FIELDS = [
  { id: 'all', label: 'Todo' },
  { id: 'reference', label: 'Referencia proveedor' },
  { id: 'barcode', label: 'Código de barras 3' },
  { id: 'name', label: 'Nombre' }
]

export function cleanArticleSearch(value) {
  return String(value || '')
    .slice(0, 80)
    .replace(/[%_[\]\\]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
}

export function articleSearchKeys(field) {
  if (!ORDER_SEARCH_FIELDS.some(item => item.id === field)) throw new Error('Tipo de búsqueda no válido.')
  return field === 'all' ? ['reference', 'barcode', 'name'] : [field]
}

export function articleSearchTerms(search) {
  const term = cleanArticleSearch(search)
  // Conserva la presentación junto al nombre: G. VINILTEX no debe encontrar CHAMPAG.
  return /(^|\s)[a-zA-Z0-9]{1,4}\./.test(term) ? [term] : term.split(' ')
}

function normalized(value) {
  return String(value || '')
    .toLocaleLowerCase('es')
    .trim()
}

export function articleMatchRank(product, search, field = 'all') {
  const term = normalized(cleanArticleSearch(search))
  const keys = articleSearchKeys(field)
  if (!term) return 3
  if (keys.some(key => normalized(product[key]) === term)) return 0
  if (keys.some(key => normalized(product[key]).startsWith(term))) return 1
  if (keys.some(key => normalized(product[key]).includes(term))) return 2
  return 3
}

export function searchDemoArticles(products, search, field = 'all') {
  const term = normalized(cleanArticleSearch(search))
  const keys = articleSearchKeys(field)
  const words = articleSearchTerms(term)
  return products
    .filter(product => !term || words.every(word => keys.some(key => normalized(product[key]).includes(word))))
    .sort(
      (a, b) =>
        articleMatchRank(a, term, field) - articleMatchRank(b, term, field) ||
        a.name.localeCompare(b.name, 'es') ||
        a.id - b.id
    )
}
