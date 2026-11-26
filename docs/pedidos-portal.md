# Pedidos y cotizaciones de clientes

## Accesos

- Clientes: `/clientes/pedidos`, con la sesión de cliente existente.
- Vendedores y administradores: `/admin-clientes/pedidos`.
- Demostración local: `/demo/pedidos` consulta el catálogo real por `/api/demo/catalog`, con tarifa Público y sin acceder a cuentas de clientes; los pedidos y el correo son simulados. `/demo/pedidos-vendedor` permite revisar las solicitudes simuladas guardadas en `sessionStorage`. Estas rutas devuelven 404 en producción y no escriben en Hasura ni envían correos.

## Datos y reglas

### Recorrido del cliente

La creación se divide en cuatro pasos: **Productos → Entrega → Revisar y enviar → Solicitud recibida**. En Productos, el pedido ocupa todo el ancho y tiene una sola barra de búsqueda encima. Los resultados aparecen en un desplegable flotante con precio, disponibilidad y acción de agregar; la búsqueda se conserva al agregar varios artículos. El desplegable permite filtrar por campo, ampliar resultados y navegar con teclado; se cierra con Escape, el botón de cerrar o al salir del buscador. Se coloca arriba o abajo según el espacio disponible. Los siguientes pasos muestran solo el contenido correspondiente y un resumen compacto. La empresa y la tarifa aplicable permanecen visibles; la empresa solo puede cambiarse en Productos, vaciando antes la selección.

Se puede volver a pasos visitados sin perder artículos, cantidades, dirección, contacto u observaciones mientras la página siga abierta. Cambiar productos o entrega requiere volver a revisar antes de enviar. No se puede avanzar sin artículos y cantidades válidas; Entrega exige dirección/ciudad, nombre del contacto y teléfono con 7–15 dígitos. Estos datos también se validan en el servidor, se guardan junto a la solicitud y se incluyen en el correo al vendedor.

El paso final se muestra únicamente después del registro y conserva el número y detalle de lo enviado. **Solicitud recibida no significa pedido aprobado**: disponibilidad, precios pendientes y entrega requieren revisión comercial. Desde ahí se puede consultar el historial o crear otra solicitud. Si cambian los precios al enviar, se mantiene el paso de revisión con los valores nuevos para otra confirmación. La demostración conserva este recorrido, pero simula el registro y el correo.

La empresa elegida debe pertenecer a las cuentas de la sesión. `CLIENTES.CODVENDEDOR` determina el vendedor. `TARIFASCLIENTE` se filtra por `CODCLIENTE` y `EMPRESA`; si no existe asignación, se usa la tarifa 1 (PUBLICO, comprobada en Hasura). Si hay varias asignaciones, se pide revisión comercial en vez de elegir una arbitrariamente.

El catálogo busca en `ARTICULOS.DESCRIPCION`, `REFPROVEEDOR` y `CODBARRAS3`. Permite buscar en todos los campos o filtrar por referencia, barras 3 y nombre. Las coincidencias exactas y los nombres que empiezan con lo escrito tienen prioridad, incluso si no aparecen en la primera tanda alfabética. Los nombres admiten varias palabras en cualquier orden; las abreviaturas como `G. VINILTEX` se conservan como frase para no mezclar presentaciones distintas. Se conservan los ceros iniciales de los códigos. El código de barras normal no está expuesto en Hasura; se usa barras 3 según lo acordado. Muestra el total encontrado y carga 30 resultados inicialmente; el botón Mostrar más amplía la lista en tandas de 30 hasta un máximo de 300. El pedido admite hasta 100 artículos diferentes y cantidades enteras, conforme a los campos `CANTIDAD` de las tablas existentes.

Se usa `PRECIOSVENTA.PBRUTO` de la tarifa aplicable, sin descuentos adicionales. No se sustituye un artículo sin precio por otra tarifa. Valores nulos, cero o moneda diferente de la moneda local 1 requieren cotización. `TARIFAS.CONIVA` identifica la base de los valores mostrados. El subtotal informa si incluye IVA; no se calculan flete ni un total definitivo de impuestos.

Stock: suma de `STOCKS.STOCK` por artículo y empresa, considerando todos sus almacenes. Es una referencia de disponibilidad; no reserva inventario ni descuenta existencias. Sin filas o sin valores, se indica disponibilidad por confirmar. Los faltantes permiten enviar la solicitud y requieren gestión comercial con el proveedor.

Al enviar, el servidor consulta de nuevo catálogo, tarifa y stock. Si cambiaron precios, devuelve los valores actualizados y exige otra confirmación del cliente. Los importes enviados desde el navegador no se guardan como fuente de precios.

## Persistencia y estados

- Con todos los precios: `PEDIDOS` y `PRODUCTOSPEDIDO`.
- Con uno o más precios pendientes: `COTIZACIONES` y `PRODUCTOSCOTIZACION`.
- `CREADO_POR`: código del vendedor asignado, o nulo si no hay vendedor activo.
- Los registros del portal se identifican con `PORTAL_PEDIDOS_V1:` en `OBSERVACIONES`. El JSON contiene estado, versión, identificador de envío, tarifa aplicada, dirección, observaciones, vendedor, estado del aviso y snapshot del stock. Las observaciones del cliente se conservan dentro de ese JSON y se muestran en el panel.
- No se cambia el significado de los registros anteriores del sistema: la bandeja consulta solo registros que tengan este marcador. Antes de conectar procesos externos, deben reconocer este formato y sus estados.
- Estados del portal: `recibido`, `en_revision`, `cotizada`, `confirmado`, `cancelado`. `guardando` marca cabeceras cuya carga de detalle no ha terminado; son visibles para revisión técnica del administrador/vendedor, pero no aparecen como solicitudes completadas del cliente.
- El vendedor puede ajustar cantidades, precios y su respuesta. Para dejar una cotización lista deben existir todos sus precios. La actualización compara la versión anterior y el contenido de la cabecera para evitar sobrescribir una revisión que ya cambió.
- El cliente puede aceptar una cotización lista. Se genera un pedido con sus cantidades y precios cotizados, se enlaza el pedido resultante y se conserva la cotización original.

Las tablas actuales no permiten inserciones anidadas mediante GraphQL: primero se crea la cabecera y después se guarda el detalle junto con la finalización de la cabecera. No se descartan errores de persistencia ni se crean pedidos simulados como alternativa en producción.

El identificador de envío y una cola por proceso evitan duplicaciones al reintentar y serializan operaciones sobre una solicitud. **Para despliegues con múltiples procesos o instancias hace falta reforzar la unicidad y el bloqueo en la base de datos** (tabla de idempotencia o procedimiento transaccional). El esquema actual no ofrece una restricción única de solicitud del portal. La cabecera y los detalles deben verificarse con una escritura controlada en un entorno de pruebas antes de habilitar tráfico real, incluyendo longitud de `OBSERVACIONES`, restricciones y comportamiento transaccional del origen SQL Server.

## Correo y permisos

El aviso se envía después de guardar, al correo del vendedor activo. Si falta, usa `ORDERS_FALLBACK_EMAIL` (opcional, sin valor predeterminado). Usa el mismo SMTP del acceso OTP. Si el correo falla, el pedido permanece guardado y el panel permite reintentar el aviso. `enviado` significa aceptado por SMTP, no confirmación de entrega al buzón.

El correo contiene productos, cantidades, precios disponibles, faltantes, empresa, cliente y enlace a la bandeja. Abrir el enlace requiere iniciar sesión. El vendedor accede con su correo registrado y OTP; su sesión recibe `vendedor_pedidos`, solo puede ver solicitudes cuyo `CREADO_POR` sea su código, y no accede a las APIs administrativas de cartera. Los administradores conservan `admin_clientes` y pueden ver la bandeja completa.

## Verificación

```powershell
npm run lint
npm run build
node --experimental-vm-modules --use-system-ca scripts/check-orders.cjs
node --experimental-vm-modules --use-system-ca scripts/check-orders.cjs --live
```

Las pruebas de escritura y correo usan dobles en memoria. La opción `--live` consulta Hasura, comprueba el catálogo real (incluidos `031501` y `G. VINILTEX`) y valida las mutaciones con `@skip(if: true)`: no inserta registros, no los modifica ni envía correos. No confirma las restricciones de escritura ni la entrega SMTP real. La demostración permite recorrer cliente → cotización → revisión comercial → aceptación en una misma pestaña.
