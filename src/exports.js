import { hasValidWorkflow, latestResolution, resolutionDurationHours, countReopens, firstInvestigationHours } from './tickets.js'

const cell = value => {
  const raw = String(value ?? '')
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(raw.normalize('NFKC')) ? "'" + raw : raw
  return '"' + safe.replaceAll('"', '""') + '"'
}
export function queueCsv(tickets) {
  const heading = ['Ticket', 'Title', 'Area', 'Severity', 'Status', 'Support team', 'Created', 'Updated']
  const rows = tickets.map(ticket => [ticket.id,ticket.title,ticket.area,ticket.severity,ticket.status,ticket.team || 'Unassigned',ticket.history[0].at,ticket.history.at(-1).at])
  return [heading,...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
export function makeBackup(tickets) {
  return JSON.stringify({ format: 'textile-erp-tickets', version: 1, tickets }, null, 2)
}

export function parseBackup(raw) {
  if (new TextEncoder().encode(raw).byteLength > 1_000_000) throw new Error('Backup is too large (1 MB limit).')
  let parsed
  try { parsed = JSON.parse(raw) } catch { throw new Error('This file is not valid JSON.') }
  if (parsed?.format !== 'textile-erp-tickets' || parsed.version !== 1 || !Array.isArray(parsed.tickets)) {
    throw new Error('Choose a supported Textile ERP backup.')
  }
  if (!parsed.tickets.every(hasValidWorkflow) || new Set(parsed.tickets.map(ticket => ticket.id)).size !== parsed.tickets.length) {
    throw new Error('Backup contains invalid or duplicate tickets (including invalid workflow history).')
  }
  return parsed.tickets
}

export function missingTickets(current, incoming) {
  const seen = new Set(current.map(ticket => ticket.id))
  return incoming.filter(ticket => {
    if (seen.has(ticket.id)) return false
    seen.add(ticket.id)
    return true
  })
}

export function downloadText(name, content, mime) {
  const url = URL.createObjectURL(new Blob([content],{type:mime}))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function historyCsv(tickets) {
  const rows = [['Ticket','Timestamp','Action','Note']]
  for (const ticket of tickets) for (const entry of ticket.history) rows.push([ticket.id,entry.at,entry.action,entry.note ?? ''])
  return rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

export function resolutionCsv(tickets) {
 const rows = [['Ticket','Area','Severity','Resolved at','Elapsed hours from creation','Reopens']];
 for (const ticket of tickets) {const resolved=latestResolution(ticket);if(!resolved) continue;const hours=resolutionDurationHours(ticket);rows.push([ticket.id,ticket.area,ticket.severity,resolved.at,hours===null?'':hours.toFixed(2),countReopens(ticket)]);}
 return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

export function investigationCsv(tickets) {
  const rows = [['Ticket','Area','Severity','Created','First investigation','Elapsed hours']];
  for (const ticket of tickets) {
    const first = ticket.history.find(entry=>entry.action==='New → Investigating');
    const hours = firstInvestigationHours(ticket);
    rows.push([ticket.id,ticket.area,ticket.severity,ticket.history[0].at,hours===null?'':first.at,hours===null?'':hours.toFixed(2)]);
  }
  return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
