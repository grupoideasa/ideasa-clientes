const fs = require('node:fs')
require('@next/env').loadEnvConfig(process.cwd())

async function main() {
  const endpoint = new URL(process.env.HASURA_GRAPHQL_ENDPOINT)
  const headers = { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.HASURA_ADMIN_SECRET }
  async function call(path, body) {
    const url = new URL(endpoint)
    url.pathname = path
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000)
    })
    const payload = await response.json()
    if (!response.ok || payload.error || payload.errors) throw new Error(JSON.stringify(payload))
    return payload
  }
  const metadata = await call('/v1/metadata', { type: 'export_metadata', args: {} })
  const source = metadata.sources.find(
    item => item.kind === 'mssql' && item.tables.some(table => table.table.name === 'ordenes_pago')
  )
  if (!source) throw new Error('No se encontro la fuente SQL Server del portal.')
  if (process.argv.includes('--apply')) {
    await call('/v2/query', {
      type: 'mssql_run_sql',
      args: {
        source: source.name,
        sql: fs.readFileSync('docs/pagos-manuales-mssql.sql', 'utf8')
      }
    })
    if (!source.tables.some(table => table.table.name === 'pagos_manuales')) {
      await call('/v1/metadata', {
        type: 'mssql_track_table',
        args: {
          source: source.name,
          table: { schema: 'dbo', name: 'pagos_manuales' }
        }
      })
    }
    await call('/v1/metadata', { type: 'reload_metadata', args: { reload_sources: [source.name] } })
    console.log('Tabla de pagos manuales preparada y registrada. Sin pagos de prueba creados.')
  }
  const result = await call(endpoint.pathname, {
    query: 'query { pagos_manuales(where: { version: { _eq: -1 } }, limit: 1) { id version resumen soportes } }'
  })
  if (!result.data) throw new Error('La tabla no esta disponible.')
  console.log('OK: esquema de pagos manuales disponible.')
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
