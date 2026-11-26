import nodemailer from 'nodemailer'

import { getEnv, requireEnv } from './env'

export function orderEmailMessage({
  number,
  kind,
  clientName,
  empresa,
  lines,
  url,
  includesTax,
  note,
  address,
  contactName,
  contactPhone
}) {
  const escape = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])
    )
  const money = value =>
    value === null || value === undefined
      ? 'Por cotizar'
      : new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP' }).format(value)
  const title = kind === 'cotizacion' ? 'Nueva cotización' : 'Nuevo pedido'
  const warnings = line =>
    line.stock === null || line.stock === undefined
      ? 'Disponibilidad por confirmar.'
      : line.quantity > line.stock
      ? `Disponibles: ${line.stock}. Requiere gestión con proveedor.`
      : ''
  const details = lines
    .map(
      line => `${line.reference} — ${line.name}: ${line.quantity} unidades × ${money(line.price)}. ${warnings(line)}`
    )
    .join('\n')
  return {
    subject: `${title} ${number} · ${clientName}`,
    text: `${title}: ${number}\nCliente: ${clientName}\nEmpresa: ${empresa}\nEntrega: ${
      address || 'Por confirmar'
    }\nContacto: ${contactName || 'Por confirmar'}\nTeléfono: ${contactPhone || 'Por confirmar'}\n\n${details}\n\n${
      includesTax ? 'Precios con IVA.' : 'Valores antes de IVA.'
    } Flete y entrega por confirmar.\nObservaciones: ${
      note || 'Sin observaciones'
    }\n\nRevisar en el portal (requiere iniciar sesión): ${url}`,
    html: `<div style="font-family:Arial,sans-serif;color:#26334a;line-height:1.6;max-width:720px;margin:auto"><h1>${escape(
      title
    )} ${escape(number)}</h1><p><b>Cliente:</b> ${escape(clientName)}<br><b>Empresa:</b> ${escape(
      empresa
    )}<br><b>Entrega:</b> ${escape(address || 'Por confirmar')}<br><b>Contacto:</b> ${escape(
      contactName || 'Por confirmar'
    )}<br><b>Teléfono:</b> ${escape(
      contactPhone || 'Por confirmar'
    )}</p><table style="border-collapse:collapse;width:100%"><thead><tr><th align="left">Artículo</th><th>Cantidad</th><th>Precio unitario</th></tr></thead><tbody>${lines
      .map(
        line =>
          `<tr><td style="border-bottom:1px solid #ddd;padding:10px">${escape(line.reference)} · ${escape(
            line.name
          )}<br><small>${escape(warnings(line))}</small></td><td align="center">${escape(
            line.quantity
          )}</td><td align="right">${escape(money(line.price))}</td></tr>`
      )
      .join('')}</tbody></table><p>${
      includesTax ? 'Precios con IVA.' : 'Valores antes de IVA.'
    } Flete y entrega por confirmar.</p><p>${escape(note || 'Sin observaciones')}</p><p><a href="${escape(
      url
    )}" style="display:inline-block;padding:12px 20px;background:#0088bd;color:white;border-radius:6px;text-decoration:none">Revisar en el portal</a></p><small>Inicia sesión con tu correo registrado para revisar la solicitud.</small></div>`
  }
}

export async function sendOrderEmail(details) {
  if (!smtpIsConfigured()) throw new Error('SMTP is not configured')
  const timeout = smtpTimeoutMs()
  const transporter = nodemailer.createTransport({
    host: requireEnv('SMTP_HOST'),
    port: Number(requireEnv('SMTP_PORT')),
    secure: getEnv('SMTP_SECURE', 'false') === 'true',
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
    auth: { user: requireEnv('SMTP_USER'), pass: requireEnv('SMTP_PASS') }
  })
  const result = await transporter.sendMail({
    to: details.to,
    from: { name: getEnv('SMTP_FROM_NAME', 'IDEASA Pedidos'), address: requireEnv('SMTP_FROM_EMAIL') },
    ...orderEmailMessage(details)
  })
  if (!result.accepted?.length || result.rejected?.length)
    throw new Error('El servidor de correo no aceptó todos los destinatarios.')
  return result
}

function smtpIsConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_PORT &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      process.env.SMTP_FROM_EMAIL
  )
}

function smtpTimeoutMs() {
  const timeout = Number(getEnv('SMTP_TIMEOUT_MS', '8000'))

  return Number.isFinite(timeout) && timeout > 0 ? timeout : 8000
}

export async function sendOtpEmail({ to, code, clientName }) {
  if (!smtpIsConfigured()) {
    throw new Error('SMTP is not configured')
  }

  const timeout = smtpTimeoutMs()
  const transporter = nodemailer.createTransport({
    host: requireEnv('SMTP_HOST'),
    port: Number(requireEnv('SMTP_PORT')),
    secure: getEnv('SMTP_SECURE', 'false') === 'true',
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
    auth: {
      user: requireEnv('SMTP_USER'),
      pass: requireEnv('SMTP_PASS')
    }
  })

  const fromName = getEnv('SMTP_FROM_NAME', 'IDEASA Pagos')
  const fromEmail = requireEnv('SMTP_FROM_EMAIL')
  const safeName = clientName || 'cliente'

  return transporter.sendMail({
    to,
    from: `"${fromName}" <${fromEmail}>`,
    subject: 'Código de acceso al portal de pagos IDEASA',
    text: `Hola ${safeName}.\n\nTu código de acceso al portal de pagos IDEASA es ${code}. Este código vence en 10 minutos.\n\nSi no solicitaste este acceso, puedes ignorar este correo.`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #172033; line-height: 1.5;">
        <p>Hola ${safeName}.</p>
        <p>Tu código de acceso al portal de pagos IDEASA es:</p>
        <p style="font-size: 28px; font-weight: 700; letter-spacing: 6px;">${code}</p>
        <p>Este código vence en 10 minutos.</p>
        <p>Si no solicitaste este acceso, puedes ignorar este correo.</p>
      </div>
    `
  })
}
