# Pagos manuales Bre-B / QR

Las llaves se configuran como texto en `BREB_KEY_002` y `BREB_KEY_003`, conservando ceros iniciales. `MANUAL_PAYMENTS_WHATSAPP` usa formato internacional: 57 seguido de los diez digitos. No se generan QR bancarios a partir de texto: subir las imagenes oficiales del banco a `public/images/payments` y configurar `BREB_QR_PATH_002` o `BREB_QR_PATH_003` con `/images/payments/nombre.png` (tambien JPG o WebP). No modificar el contenido del QR ni anunciar monto precargado o vencimiento si no lo proporciona el banco. Las ordenes conservan una copia de la llave y la ruta QR que se mostraron al crearse; no reemplazar una imagen existente con un destino distinto.

## Almacenamiento

Imagenes oficiales incorporadas sin alterar: `public/images/payments/breb-002-bancolombia-v1.jpeg` (Pinturas Idea, llave 0030458194) y `public/images/payments/breb-003-bancolombia-v1.jpeg` (Pinturas Industriales, llave 0030458723). Se pueden abrir en tamano original y descargar. No se ha confirmado su lectura en una aplicacion bancaria ni la titularidad mediante una consulta al banco.

Una orden anterior que no tenga imagen puede mostrar el QR configurado actualmente solo si su llave guardada sigue coincidiendo con la llave configurada para esa misma empresa. No se reemplaza un QR que ya estuviera guardado, ni se cambia la llave historica.

SQL Server de Hasura, tabla independiente `dbo.pagos_manuales`. Preparacion idempotente: `node --use-system-ca scripts/setup-manual-payments.cjs --apply`. La estructura esta en `docs/pagos-manuales-mssql.sql`. El script crea solo esta tabla con indices y la registra en la fuente MSSQL que contiene `ordenes_pago`. No cambia la cartera, las otras pasarelas ni los permisos de roles. Mantener la tabla accesible solo para el backend con secreto admin, nunca para roles anonimos o del navegador.

No hay fallback en memoria ni ordenes sin persistencia para el metodo manual. Los comprobantes estan en SQL Server, no en `public`, por lo que requieren incluir la tabla en las copias de seguridad y en la politica de retencion de datos personales. Hasta 3 comprobantes PNG/JPG/PDF por orden, de 3 MB cada uno; el listado excluye el contenido binario. Las descargas requieren sesion propietaria (documento, empresa y codigo cliente) o administrador, sin cache y como archivo adjunto. Se verifica tipo declarado, cabecera binaria, base64 canonico y tamano; esto no sustituye un antivirus y no se debe abrir un adjunto no confiable con herramientas inseguras.

## Flujo

- Facturas: selector Bre-B / QR. Facturas de distintas empresas se pagan en acciones separadas; el servidor recalcula montos consultando la cartera y valida pertenencia.
- Se crea un registro durable `pendiente_comprobante` y puede retomarse en Mis pagos. La misma seleccion pendiente se reanuda normalmente; no hacer una segunda transferencia si existe un registro anterior.
- Subir comprobante cambia a `pendiente_revision`, nunca a aprobado. Referencia del cliente opcional. WhatsApp abre un texto con empresa, monto y referencia; el usuario debe adjuntar el archivo manualmente. No se detecta escaneo, entrega de WhatsApp ni ingreso bancario.
- Administrador: `/admin-clientes/pagos-manuales`. Consulta paginada por estado, con 50 registros por pagina. Descarga comprobantes y verifica en el banco beneficiario, monto, moneda y referencia. Aprobar requiere casilla de verificacion y referencia bancaria; rechazar requiere motivo y permite nuevo comprobante.
- Cada revision usa version optimista: solo una actualizacion concurrente puede ganar. El estado, historial y distribucion aprobada por factura se guardan juntos en una unica escritura. Un indice unico impide aprobar la misma referencia bancaria en dos pagos de la misma empresa. Revisar tambien solapamientos con otras ordenes y pasarelas antes de aprobar: el portal no reserva saldos ni bloquea transferencias externas.
- Los pagos manuales aprobados se consultan en su propio historial y no se presentan como eventos de Wompi. No se invoca `registerApprovedPayment` ni se modifica automaticamente la cartera/ERP: la conciliacion contable permanece como tarea separada. La distribucion aprobada se conserva en `resumen.applications` para auditoria.

## Verificacion

`node --experimental-vm-modules scripts/check-manual-payments.cjs` prueba estados, montos, empresas, propiedad, archivos, concurrencia y acceso API. Con `--live` valida las mutaciones en Hasura con `@skip(if: true)`, sin crear pagos reales.

`node scripts/check-manual-payments-ui.cjs` recorre el flujo en navegador con APIs simuladas y cookies de prueba solo en local. Requiere Playwright (o `PLAYWRIGHT_MODULE_PATH` apuntando al paquete), Edge instalado y el servidor local activo. Genera capturas en el directorio temporal del sistema. No utilizar contra un servidor de produccion.

`node --experimental-vm-modules --use-system-ca scripts/check-manual-payments-e2e.cjs` ejecuta el recorrido completo para ambas empresas: seleccion, QR, comprobante invalido/valido, rechazo, reenvio, descarga privada, aprobacion e historial. Ejecuta los controladores, sesiones firmadas y reglas del portal reales; solo sustituye Hasura y la cartera por almacenamiento y facturas aisladas. Verifica tambien permisos entre clientes/empresas, bloqueo de aprobacion por clientes y separacion de las aplicaciones por factura. Requiere las mismas dependencias de navegador y servidor local. No envia WhatsApp, no hace transferencias ni escribe pagos en Hasura. Genera capturas y `resultado.json` en el directorio temporal `ideasa-manual-payments-e2e`.

`npm run lint` y `npm run build` comprueban la aplicacion. Antes de operar, verificar con el banco que ambas llaves estan registradas a nombre de las empresas correctas; el portal no dispone de un servicio para consultar el titular de una llave.
