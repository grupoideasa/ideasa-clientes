import { useEffect, useRef, useState } from 'react'

import { ORDER_SEARCH_FIELDS, articleMatchRank, cleanArticleSearch } from '../lib/order-search'
import { hasPrice } from '../lib/orders'
import { formatCurrency } from '../lib/format'
import { OrderFlowIcon } from './OrderFlow'

export default function OrderProductSearch({
  query,
  onQueryChange,
  field,
  onFieldChange,
  products,
  total,
  loading,
  limit,
  onMore,
  onSearch,
  onAdd,
  lines,
  disabled
}) {
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState('below')
  const [popoverHeight, setPopoverHeight] = useState(480)
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const addRefs = useRef([])
  const suppressFocusOpen = useRef(false)
  const canSearch = cleanArticleSearch(query).length >= 2

  useEffect(() => {
    if (!open) return
    const closeOutside = event => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    const positionPopover = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const below = window.innerHeight - rect.bottom - 12
      const above = rect.top - 90
      const next = below < 260 && above > below ? 'above' : 'below'
      setPlacement(next)
      setPopoverHeight(Math.max(160, Math.min(480, next === 'above' ? above : below)))
    }
    positionPopover()
    document.addEventListener('pointerdown', closeOutside)
    window.addEventListener('resize', positionPopover)
    window.addEventListener('scroll', positionPopover, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('resize', positionPopover)
      window.removeEventListener('scroll', positionPopover, true)
    }
  }, [open])

  function close(restoreFocus = false) {
    setOpen(false)
    if (restoreFocus && document.activeElement !== inputRef.current) {
      suppressFocusOpen.current = true
      inputRef.current?.focus({ preventScroll: true })
    }
  }

  return (
    <div
      className='order-floating-search'
      ref={rootRef}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close()
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <form
        className='order-search order-unified-search'
        role='search'
        onSubmit={event => {
          event.preventDefault()
          if (!canSearch || disabled) return
          setOpen(true)
          onSearch()
        }}
      >
        <span className='order-search-symbol'>
          <OrderFlowIcon name='search' />
        </span>
        <input
          ref={inputRef}
          role='combobox'
          aria-label='Buscar artículos por referencia, código de barras 3 o nombre'
          aria-autocomplete='none'
          aria-expanded={open}
          aria-haspopup='dialog'
          aria-controls={open ? 'order-article-results' : undefined}
          placeholder={
            field === 'reference'
              ? 'Buscar por referencia del proveedor…'
              : field === 'barcode'
              ? 'Buscar por código de barras 3…'
              : field === 'name'
              ? 'Buscar por nombre del artículo…'
              : 'Agrega productos por referencia, barras 3 o nombre…'
          }
          value={query}
          disabled={disabled}
          autoComplete='off'
          maxLength={80}
          spellCheck={false}
          onFocus={() => {
            if (suppressFocusOpen.current) {
              suppressFocusOpen.current = false
              return
            }
            if (canSearch) setOpen(true)
          }}
          onClick={() => {
            if (canSearch) setOpen(true)
          }}
          onChange={event => {
            onQueryChange(event.target.value)
            setOpen(cleanArticleSearch(event.target.value).length >= 2)
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && canSearch) {
              event.preventDefault()
              setOpen(true)
              requestAnimationFrame(() => addRefs.current[0]?.focus())
            }
          }}
        />
        {query ? (
          <button
            type='button'
            className='order-search-clear'
            aria-label='Limpiar búsqueda'
            disabled={disabled}
            onClick={() => {
              onQueryChange('')
              setOpen(false)
              suppressFocusOpen.current = true
              inputRef.current?.focus()
            }}
          >
            ×
          </button>
        ) : null}
        <button type='submit' className='order-search-button' disabled={disabled || !canSearch}>
          Buscar
        </button>
      </form>
      <p className='order-search-quick-help' style={{ visibility: open ? 'hidden' : undefined }} aria-hidden={open}>
        Busca y agrega artículos. Ajusta las cantidades directamente en tu pedido.
      </p>
      {open ? (
        <section
          id='order-article-results'
          className={`order-search-popover ${placement}`}
          style={{ maxHeight: popoverHeight }}
          role='dialog'
          aria-modal='false'
          aria-labelledby='order-article-results-title'
        >
          <header className='order-search-popover-header'>
            <div>
              <strong id='order-article-results-title'>Agregar productos</strong>
              <span role='status' aria-live='polite'>
                {loading
                  ? 'Consultando artículos y precios…'
                  : `${products.length} ${products.length === 1 ? 'resultado' : 'resultados'}${
                      total > products.length ? ` de ${total}` : ''
                    }`}
              </span>
            </div>
            <label>
              <span className='sr-only'>Buscar por</span>
              <select
                aria-label='Buscar por'
                value={field}
                disabled={disabled}
                onChange={event => onFieldChange(event.target.value)}
              >
                {ORDER_SEARCH_FIELDS.map(option => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type='button'
              className='order-search-close'
              aria-label='Cerrar resultados'
              onClick={() => close(true)}
            >
              ×
            </button>
          </header>
          {loading && !products.length ? (
            <div className='order-search-popover-empty'>Estamos consultando tu catálogo…</div>
          ) : products.length ? (
            <div className='order-floating-results'>
              {products.map((product, index) => {
                const quantity = lines.find(line => line.id === product.id)?.quantity
                return (
                  <div key={product.id} className='order-product'>
                    <div className='order-product-name'>
                      <strong>{product.name}</strong>
                      <small>
                        Ref. proveedor: {product.reference} · Barras 3: {product.barcode || 'Sin registrar'}
                        {product.brand ? ` · ${product.brand}` : ''}
                      </small>
                      <div className='order-result-badges'>
                        {articleMatchRank(product, query, field) === 0 ? (
                          <span className='order-exact-match'>Coincidencia exacta</span>
                        ) : null}
                        {quantity ? <span className='order-in-cart'>En tu pedido: {quantity}</span> : null}
                      </div>
                    </div>
                    <div className='order-product-price'>
                      <strong>{hasPrice(product.price) ? formatCurrency(product.price) : 'Por cotizar'}</strong>
                      <span
                        className={`order-stock ${
                          product.stock === null ? 'unknown' : product.stock > 0 ? '' : 'empty'
                        }`}
                      >
                        {product.stock === null
                          ? 'Stock por confirmar'
                          : product.stock > 0
                          ? `${product.stock} disponibles`
                          : 'Bajo pedido · Sin stock'}
                      </span>
                    </div>
                    <button
                      ref={element => {
                        addRefs.current[index] = element
                      }}
                      type='button'
                      className='order-add-button'
                      aria-label={`Agregar ${product.name}`}
                      disabled={disabled || loading}
                      onClick={() => onAdd(product)}
                      onKeyDown={event => {
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault()
                          const next = index + (event.key === 'ArrowDown' ? 1 : -1)
                          if (next < 0) inputRef.current?.focus()
                          else addRefs.current[Math.min(products.length - 1, next)]?.focus()
                        }
                      }}
                    >
                      ＋ <span>Agregar</span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className='order-search-popover-empty'>No encontramos artículos. Prueba otra referencia o nombre.</div>
          )}
          <footer className='order-search-popover-footer'>
            <span>Puedes agregar varios productos con la misma búsqueda.</span>
            {products.length > 0 && total > products.length ? (
              limit < 300 ? (
                <button type='button' className='ghost-button' disabled={disabled || loading} onClick={onMore}>
                  {loading ? 'Cargando…' : `Mostrar más (${products.length} de ${total})`}
                </button>
              ) : (
                <small>Afina la búsqueda para ver otros artículos.</small>
              )
            ) : (
              <small>Esc para cerrar</small>
            )}
          </footer>
        </section>
      ) : null}
    </div>
  )
}
