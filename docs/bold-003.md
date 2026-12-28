# Bold Boton de pagos: pruebas 002 y 003

Bold esta disponible para cuentas 002 y 003. Una seleccion mixta muestra un pago independiente por empresa. El servidor consulta la cartera y rechaza una orden que mezcle empresas; no confia en importes o empresa enviados por el navegador.

Estado: exclusivamente ambiente de pruebas mediante el SDK oficial BoldCheckout. Se guardan orden y facturas en SQL Server con proveedor `bold_test` y origen CLIENTES; se guarda tambien el intento antes de entregar la configuracion al navegador. La firma SHA256 se calcula en servidor con el monto en pesos COP, conservando centavos. La llave secreta nunca llega al navegador. Wompi y Bre-B no cambian.

## Datos necesarios

- `BOLD_PUBLIC_KEY_TEST_002` y `BOLD_INTEGRITY_SECRET_TEST_002` para 002.
- `BOLD_PUBLIC_KEY_TEST_003` y `BOLD_INTEGRITY_SECRET_TEST_003` para 003.
- `NEXT_PUBLIC_PORTAL_URL` con la direccion accesible del portal para regresar del checkout.

No se leen variables Datafono ni variantes tets/test de datafonos; tampoco las de produccion. Si falta una llave TEST se bloquea el inicio, sin fallback. Los nombres configurados por el usuario se mantienen. Debe confirmarse en el panel Bold que las llaves rotuladas TEST corresponden efectivamente al entorno de pruebas.

Al regresar, el boton Consultar prueba en Bold llama a `/api/payments/bold-test-status`. Esta API valida la propiedad de la orden, consulta el voucher usando la identidad TEST de su empresa, verifica referencia y monto, y guarda el resultado en eventos_pasarela como bold_test. La consulta puede tardar hasta diez minutos en reflejar una transaccion. La aprobacion de prueba NO crea pagos/pagos_aplicados ni aplica cartera real; la orden no se marca como pago confirmado contable. No se confia en un status de la URL ni se aceptan callbacks sin autenticar. El webhook productivo y la activacion de llaves reales quedan fuera de esta fase y requieren validacion separada.

Pruebas aisladas: `node --experimental-vm-modules scripts/check-bold.cjs`. Comprueban firmas, separacion por empresa, ausencia de fallback a produccion/datafonos, montos y validacion de respuesta. No realizan compras ni consultan transacciones reales.

Logo original descargado sin modificaciones desde `https://checkout.bold.co/library/assets/bold-logos/bold-light.svg`, recurso del kit oficial `https://bold.co/library/ui-kit.js`. El recurso conserva sus colores; no es un logo generado.

Referencias:
- https://developers.bold.co/pagos-en-linea/llaves-de-integracion
- https://developers.bold.co/pagos-en-linea/boton-de-pagos/integracion-manual/integracion-manual
- https://developers.bold.co/webhook
- https://developers.bold.co/graphic-resources
