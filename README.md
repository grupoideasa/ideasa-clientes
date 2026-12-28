# IDEASA Clientes Portal

Portal separado para clientes, facturas, perfil, solicitudes y pagos en línea.

El acceso es por un solo campo alfanumérico. Si se ingresa NIT o cédula, entra como cliente. Si se ingresa correo corporativo de un vendedor activo, entra a su bandeja de pedidos; los vendedores con rol `admin` conservan el panel interno completo. Si el documento existe en Pinturas Idea (`002`) y Pinturas Industriales (`003`), el portal muestra una sola experiencia con deuda global; cada factura o solicitud conserva su `EMPRESA` para registrar correctamente la acción.

## Alcance

- Proyecto actual del dashboard interno: `ideasa-dashboard`
- Este proyecto: `ideasa-clientes-portal`
- Local: `http://localhost:3000`
- Producción sugerida: `https://pagos.ideasa.com`

## Seguridad

El navegador del cliente nunca se conecta a Hasura ni recibe claves de Hasura, SMTP o claves privadas de Wompi. El cliente consume APIs propias de Next.js en `/api`; esas APIs consultan Hasura y Wompi desde backend.

## Rutas

- `/clientes`: ingreso con NIT, cédula o correo admin
- `/clientes/verificar`: validación de OTP
- `/clientes/facturas`: facturas pendientes y selección para pago
- `/clientes/pedidos`: catálogo por tarifa, pedidos y cotizaciones
- `/clientes/perfil`: datos actuales y solicitud de actualización
- `/clientes/solicitudes`: solicitudes sobre facturas
- `/clientes/pagos`: órdenes y pagos confirmados
- `/clientes/pagos/resultado`: regreso visual desde pasarela
- `/facturacion-electronica`: accesos publicos de facturacion electronica
- `/facturacion-electronica/registro`: solicitud de registro para facturacion electronica
- `/facturacion-electronica/descargar`: descarga manual por empresa, prefijo, consecutivo y documento
- `/facturacion-electronica/factura/[token]`: consulta puntual desde enlace o QR firmado
- `/admin-clientes/login`: ingreso interno con correo admin
- `/admin-clientes/verificar`: validación OTP de admin
- `/admin-clientes`: resumen interno
- `/admin-clientes/cartera`: cartera global
- `/admin-clientes/pedidos`: revisión de pedidos y cotizaciones; vendedores ven únicamente los asignados
- `/admin-clientes/solicitudes`: solicitudes de clientes

## Variables

Copia `.env.example` a `.env` y completa los valores reales solo en tu ambiente local o proveedor de hosting. No subas `.env` a Git.

Las variables `FACTURACION_API_*` quedan preparadas para la API REST externa de facturacion electronica. Mientras `FACTURACION_API_URL` este vacia, el portal responde en modo de prueba para validar la estructura.

```bash
npm install
npm run dev
```

## Metodos de pago

Los cobros reales habilitados son Wompi y Bre-B / QR. Wompi utiliza credenciales separadas para las empresas `002` y `003`; cada orden pertenece a una sola empresa. Bre-B es manual, con QR oficial por empresa, comprobante privado y revision del administrador. Bold utiliza exclusivamente las llaves TEST de Boton de pagos para ambas empresas: registra ordenes e intentos como `bold_test`, abre el SDK oficial y permite consultar el resultado sin aplicar pruebas a cartera real. Ver [Bold en pruebas](docs/bold-003.md).

Mercado Pago fue retirado: no hay checkout ni webhook activo para ese proveedor. Los registros historicos se conservan, incluidos sus comprobantes. Las APIs rechazan proveedores retirados o desconocidos, en lugar de convertirlos automaticamente en pagos Wompi.

Configura `NEXT_PUBLIC_PORTAL_URL` con el dominio HTTPS real al publicar el portal y registra `/api/webhooks/wompi` en Wompi. El HTTPS publico sigue siendo necesario para recibir notificaciones de Wompi; no depende de la integracion retirada.

Pruebas aisladas: `node --experimental-vm-modules scripts/check-payment-methods.cjs`.

Wompi solo permite abrir el checkout despues de guardar la orden, las facturas y el intento en la base de datos. No se admite continuar en memoria ni sin persistencia en ningun entorno. Los errores del webhook tampoco se ocultan y los reintentos completan registros parciales sin duplicarlos. Ver [persistencia de Wompi](docs/wompi-persistencia.md), incluidos los limites de reintento y la necesidad de monitorizacion.

## Documentación

- [Arquitectura](docs/arquitectura-portal-clientes.md)
- [Tablas nuevas sugeridas](docs/schema-cliente-portal.sql)
- [Pedidos y cotizaciones: integración, configuración y pruebas](docs/pedidos-portal.md)
- [Pago manual Bre-B: comprobantes, validacion y almacenamiento](docs/pagos-manuales.md)
- [Wompi: persistencia obligatoria y recuperacion](docs/wompi-persistencia.md)

La vista `/demo/pedidos` permite probar búsquedas sobre el catálogo real con tarifa Público; `/demo/pedidos-vendedor` permite revisar las solicitudes simuladas. Los pedidos y correos de estas vistas son de demostración; no escriben en Hasura ni están disponibles en producción.
