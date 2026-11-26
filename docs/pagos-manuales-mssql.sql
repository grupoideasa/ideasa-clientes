-- Extension aislada del portal. No modifica las tablas de cartera ni pasarelas.
IF OBJECT_ID(N'dbo.pagos_manuales', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.pagos_manuales (
    id uniqueidentifier NOT NULL PRIMARY KEY,
    cod_cliente int NOT NULL,
    documento nvarchar(100) NOT NULL,
    empresa nvarchar(3) NOT NULL,
    referencia nvarchar(100) NOT NULL UNIQUE,
    total_centavos int NOT NULL CHECK (total_centavos > 0),
    moneda nvarchar(3) NOT NULL CHECK (moneda = N'COP'),
    estado nvarchar(30) NOT NULL CHECK (estado IN (
      N'pendiente_comprobante', N'pendiente_revision', N'rechazado', N'aprobado'
    )),
    version int NOT NULL CHECK (version > 0),
    resumen nvarchar(max) NOT NULL CHECK (ISJSON(resumen) = 1),
    soportes nvarchar(max) NOT NULL CHECK (ISJSON(soportes) = 1),
    transaccion_banco nvarchar(100) NULL,
    creado_en datetimeoffset NOT NULL,
    actualizado_en datetimeoffset NOT NULL,
    CHECK (empresa IN (N'002', N'003')),
    CHECK (estado <> N'aprobado' OR transaccion_banco IS NOT NULL)
  );
  CREATE INDEX IX_pagos_manuales_cliente ON dbo.pagos_manuales(documento, empresa, cod_cliente, creado_en DESC);
  CREATE UNIQUE INDEX UX_pagos_manuales_transaccion ON dbo.pagos_manuales(empresa, transaccion_banco)
    WHERE transaccion_banco IS NOT NULL;
END;

IF COL_LENGTH(N'dbo.pagos_manuales', N'solicitud_clave') IS NULL
BEGIN
  ALTER TABLE dbo.pagos_manuales ADD solicitud_clave nvarchar(64) NULL;
END;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_pagos_manuales_solicitud' AND object_id = OBJECT_ID(N'dbo.pagos_manuales'))
BEGIN
  EXEC(N'CREATE UNIQUE INDEX UX_pagos_manuales_solicitud ON dbo.pagos_manuales(solicitud_clave) WHERE solicitud_clave IS NOT NULL');
END;
