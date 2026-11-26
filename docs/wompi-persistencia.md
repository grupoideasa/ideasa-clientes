# Persistencia obligatoria de Wompi

La base de datos es obligatoria tanto en desarrollo como en produccion. No existen ordenes temporales, guardado en memoria ni ordenes firmadas sin persistencia. La antigua variable `PAYMENT_PERSISTENCE_OPTIONAL` no se consulta: un valor antiguo `true` tampoco permite omitir registros. Las ordenes temporales generadas antes de este cambio no se aceptan para iniciar nuevos pagos; el cliente debe crear una orden desde sus facturas.

## Antes del checkout

Las nuevas filas de `ordenes_pago` creadas por este proyecto guardan `origen_portal = CLIENTES` desde el servidor. No se acepta el origen enviado por el navegador ni se depende de una variable configurable. El origen se incluye en las consultas de ordenes, pero no se reescribe al abrir un intento o procesar el webhook: los registros existentes conservan su valor, incluido NULL. Esto identifica la plataforma que creo la orden, no el rol de quien inicio sesion ni la empresa 002/003.

Actualmente la columna se habilito en Hasura solo para `ordenes_pago`. No se escribe en las otras tablas ni en `pagos_manuales` porque todavia no tienen ese campo; la propagacion queda pendiente de su ampliacion de esquema.

1. Guardar la orden y comprobar su identificador persistente.
2. Guardar las facturas y verificar el numero de detalles insertados.
3. Antes de iniciar el intento, consultar de nuevo la orden y sus facturas desde Hasura. Comprobar empresa unica, importes positivos, ausencia de facturas duplicadas y suma exacta contra el total.
4. Guardar el intento de pago y comprobar el identificador y URL devueltos por la base.
5. Solo entonces la API entrega la URL de Wompi al navegador. Si hay un error de almacenamiento se responde HTTP 503 sin URL. Una orden incompleta puede permanecer en la base para auditoria, pero no permite abrir el checkout.

## Confirmacion y reintentos

El webhook guarda primero el evento recibido. No responde HTTP 200 a una notificacion aprobada hasta completar pago, distribucion por factura, estado de los intentos y estado final de la orden. Una referencia inexistente o un importe/moneda inconsistente producen un error, no un pago ficticio. Los errores de base no se convierten en resultados exitosos.

Las operaciones de guardado no constituyen una unica transaccion entre tablas: si se interrumpen, pueden quedar filas parciales persistentes. El siguiente envio consulta lo guardado y completa los pasos pendientes. Se usan identificadores deterministas para eventos, nuevas transacciones y sus aplicaciones; las claves primarias impiden que dos ejecuciones nuevas creen la misma fila. Se conservan los registros anteriores y se verifica que coincidan con orden, importe y moneda antes de retomarlos. Una distribucion historica inconsistente se bloquea para revision, sin borrar ni reemplazar datos. Cada transaccion tiene un numero de comprobante propio, incluso si otra transaccion aprobada comparte referencia.

La identidad del evento incluye el estado y parte del checksum: un cambio de estado en el mismo segundo o una peticion con firma invalida no bloquean la notificacion autentica posterior.

Si la base guardo una insercion y se perdio la respuesta, se vuelve a consultar antes de tratarla como fallida. Las escrituras pendientes que no puedan verificarse mantienen una respuesta de error. Las notificaciones repetidas no se omiten solo por existir el evento: deben completar tambien la conciliacion pendiente.

Segun la [documentacion oficial de eventos Wompi](https://docs.wompi.co/docs/colombia/eventos/), una respuesta distinta de HTTP 200 provoca hasta tres reintentos en las siguientes 24 horas. Esto no es una garantia de entrega indefinida. Una caida prolongada requiere alertas, revision de Wompi y conciliacion de las notificaciones pendientes; el cliente no debe pagar nuevamente para resolver un error de registro. El dinero ya aprobado en Wompi no se revierte por una falla del portal. Las copias de seguridad, disponibilidad y monitorizacion de SQL Server siguen siendo necesarias.

## Verificacion

- `node --experimental-vm-modules scripts/check-wompi-persistence.cjs`: cortes antes y despues de escrituras, bloqueo de checkout, recuperacion parcial, notificaciones repetidas/concurrentes y comprobantes por transaccion. Los datos y Hasura se simulan; no se cobra ni se escribe en la base real.
- Agregar `--live` valida las operaciones GraphQL contra el esquema configurado con `@skip(if: true)`, sin ejecutarlas.
- Agregar `--browser` recorre fallos de guardado desde la pagina de facturas de ambas empresas en un servidor local. Requiere Playwright (`PLAYWRIGHT_MODULE_PATH` opcional), Edge y el portal local activo. Usa APIs reales con Hasura/cartera simulados, genera capturas temporales y no abre el sitio de Wompi.
- `npm run lint` y `npm run build` verifican el proyecto.
