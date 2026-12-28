let loading
export async function openBoldTest(config) {
  if (!window.BoldCheckout) {
    if (!loading)
      loading = new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = 'https://checkout.bold.co/library/boldPaymentButton.js'
        script.onload = resolve
        script.onerror = () => {
          script.remove()
          loading = null
          reject(new Error('No se pudo cargar Bold.'))
        }
        document.head.appendChild(script)
      })
    await loading
  }
  if (!window.BoldCheckout) {
    loading = null
    throw new Error('Bold no esta disponible.')
  }
  const checkout = new window.BoldCheckout(config)
  checkout.open()
}
