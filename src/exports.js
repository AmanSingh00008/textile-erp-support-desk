import { teamWorkload, openPhaseHours, hasValidWorkflow, latestResolution, resolutionDurationHours, countReopens, firstInvestigationHours, waitingRequest, waitingAgeHours, openAgeHours, currentOpenHours, totalOpenHours, isStale } from './tickets.js'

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

// Compare the fields presented by this demo, independent of JSON property order.
function sameTicket(a, b) {
  return ['id','title','details','area','severity','status'].every(key => a[key] === b[key]) &&
    (a.team || '') === (b.team || '') && a.history.length === b.history.length &&
    a.history.every((event, i) => event.action === b.history[i].action &&
      Date.parse(event.at) === Date.parse(b.history[i].at) && (event.note || '') === (b.history[i].note || ''))
}

export function previewTicketImport(current, incoming) {
  const seen = new Map(current.map(ticket => [ticket.id,ticket]))
  const additions = [], identical = [], conflicts = []
  for (const ticket of incoming) {
    const existing = seen.get(ticket.id)
    if (!existing) {
      additions.push(ticket)
      seen.set(ticket.id,ticket)
    } else if (sameTicket(existing,ticket)) identical.push(ticket.id)
    else conflicts.push(ticket.id)
  }
  return { additions, identical, conflicts }
}

export function missingTickets(current, incoming) {
  return previewTicketImport(current, incoming).additions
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
 const rows = [['Ticket','Area','Severity','Resolved at','Elapsed hours from creation','Reopens','Total open episode hours']];
 for (const ticket of tickets) {const resolved=latestResolution(ticket);if(!resolved) continue;const hours=resolutionDurationHours(ticket);rows.push([ticket.id,ticket.area,ticket.severity,resolved.at,hours===null?'':hours.toFixed(2),countReopens(ticket),totalOpenHours(ticket).toFixed(2)]);}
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

// Export only current waiting incidents, excluding issue descriptions and request notes.
export function waitingCsv(tickets, now = Date.now()) {
  const rows = [['Ticket','Area','Severity','Support team','Waiting since','Elapsed waiting hours']];
  for (const ticket of tickets) {
    const request = waitingRequest(ticket);
    const hours = waitingAgeHours(ticket, now);
    if (!request || hours === null || !Number.isFinite(hours)) continue;
    rows.push([ticket.id,ticket.area,ticket.severity,ticket.team || 'Unassigned',request.at,hours.toFixed(2)]);
  }
  return rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Handover export: omit issue wording, request notes and resolution details.
export function openWorkloadCsv(tickets, now = Date.now()) {
  const rows = [['Ticket','Area','Severity','Status','Support team','Hours since creation','Hours since update','Follow-up needed','Current open episode hours','Total open episode hours']];
  for (const ticket of tickets) {
    const age = openAgeHours(ticket,now);
    if (age === null || !Number.isFinite(age)) continue;
    const sinceUpdate = Math.max(0,(now-Date.parse(ticket.history.at(-1).at))/3600000);
    if (!Number.isFinite(sinceUpdate)) continue;
    rows.push([ticket.id,ticket.area,ticket.severity,ticket.status,ticket.team || 'Unassigned',age.toFixed(2),sinceUpdate.toFixed(2),isStale(ticket,now)?'Yes':'No',currentOpenHours(ticket,now).toFixed(2),totalOpenHours(ticket,now).toFixed(2)]);
  }
  return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

// Phase report keeps elapsed time separate from staff effort and omits wording.
export function openPhaseCsv(tickets, now = Date.now()) {
  const rows = [['Ticket','Area','Severity','Status','Support team','New hours','Investigating hours','Waiting for operator hours','Total open episode hours']];
  for (const ticket of tickets) {
    const phases = openPhaseHours(ticket, now);
    rows.push([ticket.id,ticket.area,ticket.severity,ticket.status,ticket.team || 'Unassigned',
      phases.New.toFixed(2),phases.Investigating.toFixed(2),phases['Waiting for operator'].toFixed(2),totalOpenHours(ticket, now).toFixed(2)]);
  }
  return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

// Shift workload summary contains only aggregate counts, no incident identifiers or wording.
export function teamWorkloadCsv(tickets, now = Date.now()) {
  const heading = ['Support team','Open','Critical open','Waiting for operator','Needs follow-up (24h)'];
  const rows = teamWorkload(tickets, now).map(row => [row.team,row.open,row.critical,row.waiting,row.followUp]);
  return [heading,...rows].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
