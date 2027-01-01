export const AREAS = ['Production', 'Inventory', 'Quality', 'Dispatch', 'Reporting']
export const TEAMS = ['Service Desk', 'Application Support', 'Reporting']
export const SEVERITIES = ['Low', 'Medium', 'High', 'Critical']
export const FLOW = {
  'New': ['Investigating'],
  'Investigating': ['Resolved', 'Waiting for operator'],
  'Waiting for operator': ['Investigating'],
  'Resolved': ['Investigating'],
}
export const STATES = Object.keys(FLOW)
export const STORAGE_KEY = 'textile-erp-support-v1'

// Persist only unambiguous, real calendar timestamps. Date.parse alone also
// accepts zone-less dates and can normalize impossible dates to the next month.
function isTicketTimestamp(at) {
  if (typeof at !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(at)
  if (!match) return false
  const [, y, m, d, h, min, sec] = match.map(Number)
  const leap = y%4 === 0 && (y%100 !== 0 || y%400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (m < 1 || m > 12 || d < 1 || d > days[m-1] || h > 23 || min > 59 || sec > 59) return false
  return Number.isFinite(Date.parse(at)) && /^\d{4}-/.test(new Date(at).toISOString())
}

function validateEventTime(at, previous) {
  if (!isTicketTimestamp(at)) throw new Error('Invalid ticket timestamp.')
  if (previous !== undefined && Date.parse(at) < Date.parse(previous)) {
    throw new Error('The event time is earlier than the last ticket update. Check the device clock and retry.')
  }
}

export function createTicket(fields, { id, at }) {
  validateEventTime(at)
  const title = String(fields.title ?? '').trim()
  const details = String(fields.details ?? '').trim()
  if (title.length < 5 || title.length > 80) throw new Error('Enter a title between 5 and 80 characters.')
  if (details.length < 10 || details.length > 500) throw new Error('Enter details between 10 and 500 characters.')
  if (!AREAS.includes(fields.area) || !SEVERITIES.includes(fields.severity)) throw new Error('Choose a valid area and severity.')
  return { id, title, details, area: fields.area, severity: fields.severity, status: 'New', history: [{ at, action: 'Ticket created' }] }
}

export function reviseTicket(ticket, fields, at) {
  if (ticket.status === 'Resolved') throw new Error('Reopen the ticket before editing the issue.')
  const validated = createTicket({ ...ticket, ...fields, area: ticket.area, severity: ticket.severity }, { id: ticket.id, at })
  if (validated.title === ticket.title && validated.details === ticket.details) return ticket
  validateEventTime(at, ticket.history.at(-1).at)
  return { ...ticket, title: validated.title, details: validated.details,
    history: [...ticket.history, { at, action: 'Issue wording updated' }],
  }
}

export function transitionTicket(ticket, next, note, at) {
  if (!FLOW[ticket.status]?.includes(next)) throw new Error('That status change is not allowed.')
  const reason = String(note ?? '').trim()
  if (next === 'Waiting for operator' && reason.length < 5) throw new Error('Explain what information is needed from the operator.')
  if (next === 'Resolved' && reason.length < 5) throw new Error('Add a resolution note of at least 5 characters.')
  if (reason.length > 240) throw new Error('Keep the note within 240 characters.')
  validateEventTime(at, ticket.history.at(-1).at)
  return {
    ...ticket,
    status: next,
    history: [...ticket.history, { at, action: `${ticket.status} → ${next}`, note: reason }],
  }
}

export function waitingRequest(ticket) {
  if (ticket.status !== 'Waiting for operator') return null
  const entry = [...ticket.history].reverse().find(item => item.action === 'Investigating → Waiting for operator')
  return entry?.note ? {note:entry.note, at:entry.at} : null
}

export function appendTicketNote(ticket, note, at) {
  const clean = String(note ?? '').trim()
  if (clean.length < 5 || clean.length > 240) throw new Error('Enter a note between 5 and 240 characters.')
  validateEventTime(at, ticket.history.at(-1).at)
  return { ...ticket, history: [...ticket.history, { at, action: 'Support note added', note: clean }] }
}

export function rerouteTicket(ticket, area, severity, at) {
  if (!AREAS.includes(area) || !SEVERITIES.includes(severity)) throw new Error('Choose a valid area and severity.')
  if (area === ticket.area && severity === ticket.severity) return ticket
  validateEventTime(at, ticket.history.at(-1).at)
  return { ...ticket, area, severity, history: [...ticket.history, { at, action: 'Routing updated', note: `${ticket.area} / ${ticket.severity} → ${area} / ${severity}` }] }
}

export function assignTicket(ticket, team, at) {
  if (team !== '' && !TEAMS.includes(team)) throw new Error('Choose a valid support team.')
  if ((ticket.team ?? '') === team) return ticket
  validateEventTime(at, ticket.history.at(-1).at)
  return { ...ticket, team, history: [...ticket.history, { at, action: 'Assignment changed', note: team || 'Unassigned' }] }
}

export function filterTickets(tickets, { query = '', status = '', severity = '', area = '', team = '', searchHistory = false, createdFrom = '', createdTo = '', openOnly = false, staleOnly = false, now = Date.now() } = {}) {
  const normalize = value => value.normalize('NFKC').toLowerCase()
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  return tickets.filter(ticket => {
    // Apply cheap queue constraints first; normalize each search field only once.
    if ((staleOnly && !isStale(ticket, now)) ||
        (openOnly && ticket.status === 'Resolved') ||
        (status && ticket.status !== status) ||
        (severity && ticket.severity !== severity) ||
        (area && ticket.area !== area) ||
        (team && team !== (ticket.team || 'Unassigned'))) return false
    if (createdFrom || createdTo) {
      const day = new Date(ticket.history[0].at).toISOString().slice(0,10)
      if ((createdFrom && day < createdFrom) || (createdTo && day > createdTo)) return false
    }
    if (terms.length === 0) return true
    const values = [ticket.id, ticket.title, ticket.details, ticket.area, ticket.status, ticket.severity, ticket.team || 'Unassigned',
      ...(searchHistory ? ticket.history.flatMap(entry => [entry.action, entry.note ?? '']) : [])].map(normalize)
    return terms.every(term => values.some(value => value.includes(term)))
  })
}

export function prioritizeTickets(tickets) {
  return [...tickets].sort((a, b) =>
    Number(a.status === 'Resolved') - Number(b.status === 'Resolved') ||
    SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) ||
    Date.parse(b.history[0].at) - Date.parse(a.history[0].at))
}

export function mostRecentlyUpdated(tickets, oldest = false) {
  const direction = oldest ? 1 : -1
  return [...tickets].sort((a, b) => direction * (Date.parse(a.history.at(-1).at) - Date.parse(b.history.at(-1).at)))
}

export function sortByCreated(tickets, oldest = false) {
  const direction = oldest ? 1 : -1
  return [...tickets].sort((a, b) => direction * (Date.parse(a.history[0].at) - Date.parse(b.history[0].at)))
}

export function isStale(ticket, now = Date.now()) {
  return ticket.status !== 'Resolved' && now - Date.parse(ticket.history.at(-1).at) >= 24 * 60 * 60 * 1000
}

export function summarize(tickets) {
  return {
    open: tickets.filter(ticket => ticket.status !== 'Resolved').length,
    critical: tickets.filter(ticket => ticket.status !== 'Resolved' && ticket.severity === 'Critical').length,
    waiting: tickets.filter(ticket => ticket.status === 'Waiting for operator').length,
    resolved: tickets.filter(ticket => ticket.status === 'Resolved').length,
  }
}

export function openByTeam(tickets) {
  const counts = Object.fromEntries([...TEAMS, 'Unassigned'].map(team => [team, 0]))
  for (const ticket of tickets) {
    const team = TEAMS.includes(ticket.team) ? ticket.team : 'Unassigned'
    if (ticket.status !== 'Resolved') counts[team]++
  }
  return counts
}

// Team workload counts are based on current routing and status; critical,
// waiting and follow-up are independent, possibly overlapping subsets.
export function teamWorkload(tickets, now = Date.now()) {
  const rows = [...TEAMS, 'Unassigned'].map(team => ({ team, open:0, critical:0, waiting:0, followUp:0 }));
  const byTeam = new Map(rows.map(row => [row.team, row]));
  for (const ticket of tickets) {
    if (ticket.status === 'Resolved') continue;
    const row = byTeam.get(ticket.team) ?? byTeam.get('Unassigned');
    row.open++;
    if (ticket.severity === 'Critical') row.critical++;
    if (ticket.status === 'Waiting for operator') row.waiting++;
    if (isStale(ticket, now)) row.followUp++;
  }
  return rows;
}

export function openBySeverity(tickets) {
  const counts = Object.fromEntries(SEVERITIES.map(level => [level, 0]))
  for (const ticket of tickets) {
    if (ticket.status !== 'Resolved' && SEVERITIES.includes(ticket.severity)) counts[ticket.severity]++
  }
  return counts
}

export function openByArea(tickets) {
  const counts = Object.fromEntries(AREAS.map(area => [area, 0]))
  for (const ticket of tickets) {
    if (ticket.status !== 'Resolved' && AREAS.includes(ticket.area)) counts[ticket.area]++
  }
  return counts
}

export function isValidTicket(ticket) {
  return ticket && [ticket.id, ticket.title, ticket.details].every(value => typeof value === 'string') &&
    ticket.id.trim().length > 0 && ticket.title.trim().length >= 5 && ticket.title.trim().length <= 80 &&
    ticket.details.trim().length >= 10 && ticket.details.trim().length <= 500 &&
    (ticket.team === undefined || ticket.team === '' || TEAMS.includes(ticket.team)) &&
    AREAS.includes(ticket.area) && SEVERITIES.includes(ticket.severity) && STATES.includes(ticket.status) &&
    Array.isArray(ticket.history) && ticket.history.length > 0 &&
    ticket.history.every(entry => entry && typeof entry.action === 'string' &&
      isTicketTimestamp(entry.at) &&
      (entry.note === undefined || typeof entry.note === 'string'))
}

// Replay the workflow rather than trusting the stored status and action labels.
export function hasValidWorkflow(ticket) {
  if (!isValidTicket(ticket) || ticket.history[0].action !== 'Ticket created') return false
  let status = 'New'
  let lastTeam = null
  let lastRoute = null
  const routing = new Set(AREAS.flatMap(area => SEVERITIES.map(severity => `${area} / ${severity}`)))
  let previous = Date.parse(ticket.history[0].at)
  for (const entry of ticket.history.slice(1)) {
    const timestamp = Date.parse(entry.at)
    if (timestamp < previous) return false
    previous = timestamp
    const note = (entry.note ?? '').trim()
    if (note.length > 240) return false
    // These actions do not change the workflow state.
    if (entry.action === 'Support note added') {
      if (note.length < 5) return false
      continue
    }
    if (entry.action === 'Issue wording updated') {
      if (status === 'Resolved') return false
      continue
    }
    if (entry.action === 'Assignment changed') {
      if (note !== 'Unassigned' && !TEAMS.includes(note)) return false
      if (lastTeam === note) return false
      lastTeam = note
      continue
    }
    if (entry.action === 'Routing updated') {
      const [from, to, ...extra] = note.split(' → ')
      if (extra.length || !routing.has(from) || !routing.has(to) || from === to ||
          (lastRoute !== null && lastRoute !== from)) return false
      lastRoute = to
      continue
    }
    const next = FLOW[status].find(value => entry.action === status + ' → ' + value)
    if (!next) return false
    if ((next === 'Resolved' || next === 'Waiting for operator') && note.length < 5) return false
    status = next
  }
  return ticket.status === status &&
    (lastTeam === null || lastTeam === (ticket.team || 'Unassigned')) &&
    (lastRoute === null || lastRoute === `${ticket.area} / ${ticket.severity}`)
}

export function restoreTickets(storage, fallback) {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (raw == null) return {tickets:fallback, canSave:true, raw:null}
    const tickets = JSON.parse(raw)
    if (Array.isArray(tickets)) {
      const seen = new Set()
      const valid = tickets.filter(ticket => {
        if (!hasValidWorkflow(ticket) || seen.has(ticket.id)) return false
        seen.add(ticket.id)
        return true
      })
      if (valid.length === tickets.length) return {tickets:valid, canSave:true, raw}
      // Let operators inspect valid records without replacing the damaged original.
      return {tickets:valid.length ? valid : fallback, canSave:false}
    }
  } catch { /* Keep corrupted or inaccessible originals untouched. */ }
  return {tickets:fallback, canSave:false}
}

export function loadTickets(storage, fallback) {
  return restoreTickets(storage, fallback).tickets
}

const sample = (id, title, details, area, severity, at) => createTicket({ title, details, area, severity }, { id, at })
export const seedTickets = [
  sample('TX-104', 'Finished roll label not printing', 'Dispatch workstation shows an empty label preview after a lot is selected.', 'Dispatch', 'Critical', '2026-12-12T10:10:00Z'),
  transitionTicket(
    sample('TX-103', 'Yarn stock differs across screens', 'The daily inventory report shows more cones than the warehouse summary for sample lot Y-218.', 'Inventory', 'High', '2026-12-12T08:25:00Z'),
    'Investigating', 'Comparing report filters and transaction timestamps.', '2026-12-12T09:40:00Z'),
  transitionTicket(
    transitionTicket(
      sample('TX-102', 'Quality report missing shift filter', 'The morning shift does not appear in the report filter at the sample facility.', 'Reporting', 'Medium', '2026-12-11T11:30:00Z'),
      'Investigating', '', '2026-12-11T12:00:00Z'),
    'Resolved', 'Updated the saved filter to include all active shifts.', '2026-12-11T14:15:00Z'),
]

export function latestResolution(ticket) {
  if (ticket.status !== 'Resolved') return null
  const entry = [...ticket.history].reverse().find(item => item.action === 'Investigating → Resolved')
  return entry?.note ? {note:entry.note,at:entry.at} : null
}

export function openAgeHours(ticket, now = Date.now()) {
  if (ticket.status === 'Resolved') return null
  return Math.max(0, (now - Date.parse(ticket.history[0].at)) / 3600000)
}

// Track the current open episode separately from the original creation age.
// A reopened incident starts its next open episode at the last reopening.
export function currentOpenSince(ticket) {
  if (ticket.status === 'Resolved') return null;
  for (let index = ticket.history.length - 1; index >= 0; index--) {
    const entry = ticket.history[index];
    if (entry.action === 'Resolved → Investigating') return entry.at;
  }
  return ticket.history[0].at;
}

export function currentOpenHours(ticket, now = Date.now()) {
  const since = currentOpenSince(ticket);
  return since === null ? null : Math.max(0, (now - Date.parse(since)) / 3600000);
}

export function sortCurrentOpenOldest(tickets) {
  // Resolve timestamps once per record; keep resolved issues last.
  return tickets.map(ticket => ({ ticket, since: currentOpenSince(ticket) }))
    .sort((a,b) => Number(a.since === null) - Number(b.since === null) ||
      (a.since !== null && b.since !== null ? Date.parse(a.since) - Date.parse(b.since) : 0))
    .map(({ticket}) => ticket);
}

// Sum the historical open episodes, excluding time between resolution and reopening.
export function totalOpenHours(ticket, now = Date.now()) {
  let since = Date.parse(ticket.history[0].at);
  let elapsed = 0;
  for (const entry of ticket.history.slice(1)) {
    if (entry.action === 'Investigating → Resolved') {
      if (since !== null) elapsed += Math.max(0, Date.parse(entry.at) - since);
      since = null;
    } else if (entry.action === 'Resolved → Investigating') {
      since = Date.parse(entry.at);
    }
  }
  if (since !== null) elapsed += Math.max(0, now - since);
  return elapsed / 3600000;
}

// Prioritize recurring open incidents by cumulative open time, not the
// time since initial creation or the latest reopening alone. Resolved
// incidents remain after actionable ones.
export function sortTotalOpenLongest(tickets, now = Date.now()) {
  return tickets.map(ticket => ({ticket, hours: totalOpenHours(ticket, now)}))
    .sort((a,b) => Number(a.ticket.status === 'Resolved') - Number(b.ticket.status === 'Resolved') ||
      b.hours - a.hours ||
      SEVERITIES.indexOf(b.ticket.severity) - SEVERITIES.indexOf(a.ticket.severity) ||
      Date.parse(a.ticket.history[0].at) - Date.parse(b.ticket.history[0].at) ||
      a.ticket.id.localeCompare(b.ticket.id))
    .map(({ticket}) => ticket);
}

// Elapsed time in each open workflow state, across all recorded episodes.
// Notes, routing and assignment changes do not start new phases. Completed
// phases are preserved even if the device clock is now behind the record.
export function openPhaseHours(ticket, now = Date.now()) {
  const totals = { New: 0, Investigating: 0, 'Waiting for operator': 0 };
  let status = 'New';
  let since = Date.parse(ticket.history[0].at);
  for (const entry of ticket.history.slice(1)) {
    const next = FLOW[status].find(value => entry.action === status + ' → ' + value);
    if (!next) continue;
    const at = Date.parse(entry.at);
    if (status !== 'Resolved') totals[status] += Math.max(0, at - since);
    status = next;
    since = at;
  }
  if (status !== 'Resolved') totals[status] += Math.max(0, now - since);
  return Object.fromEntries(Object.entries(totals).map(([key, ms]) => [key, ms / 3600000]));
}

export function followUpCount(tickets, now = Date.now()) {
  return tickets.reduce((count, ticket) => count + Number(isStale(ticket, now)), 0)
}

export function filterByUpdateDate(tickets, from, to) {
  return tickets.filter(ticket => {
    const day = new Date(ticket.history.at(-1).at).toISOString().slice(0,10)
    return (!from || day >= from) && (!to || day <= to)
  })
}

export function countReopens(ticket) {
  return ticket.history.filter(entry => entry.action === 'Resolved → Investigating').length
}

export function resolutionDurationHours(ticket) {
  const resolution = latestResolution(ticket)
  if (!resolution) return null
  const elapsed = Date.parse(resolution.at) - Date.parse(ticket.history[0].at)
  return elapsed >= 0 && Number.isFinite(elapsed) ? elapsed / 3600000 : null
}

export function waitingAgeHours(ticket, now = Date.now()) {
  const request = waitingRequest(ticket)
  if (!request) return null
  return Math.max(0, (now - Date.parse(request.at))/3600000)
}

// Prioritize current unanswered operator requests. Earlier waiting episodes
// and later support notes do not change the start of the current request.
export function sortCurrentWaitingOldest(tickets) {
  return tickets.map(ticket => ({ticket, at: waitingRequest(ticket)?.at ?? null}))
    .sort((a,b) => Number(a.at === null) - Number(b.at === null) ||
      (a.at !== null && b.at !== null ? Date.parse(a.at) - Date.parse(b.at) : 0))
    .map(({ticket}) => ticket)
}

export function countByStatus(tickets) {
  const counts = Object.fromEntries(STATES.map(status=>[status,0]));
  for (const ticket of tickets) if (STATES.includes(ticket.status)) counts[ticket.status]++;
  return counts;
}

export function prioritizeOldestTickets(tickets) {
  return [...tickets].sort((a,b)=>Number(a.status==='Resolved')-Number(b.status==='Resolved') || SEVERITIES.indexOf(b.severity)-SEVERITIES.indexOf(a.severity) || Date.parse(a.history[0].at)-Date.parse(b.history[0].at));
}

export function waitingOverHours(ticket, hours, now = Date.now()) {
  const age = waitingAgeHours(ticket, now);
  return age !== null && age >= hours;
}

export function firstInvestigationHours(ticket) {
  const entry = ticket.history.find(entry=>entry.action==='New → Investigating');
  if (!entry) return null;
  const elapsed=Date.parse(entry.at)-Date.parse(ticket.history[0].at);
  return Number.isFinite(elapsed)&&elapsed>=0?elapsed/3600000:null;
}

export function unresolvedUnassigned(tickets) {
 return tickets.filter(ticket=>ticket.status!=='Resolved'&&!ticket.team);
}

export function adjustDateRange(filters, key, value) {
  const from=key.endsWith('From') ? key : key.replace(/To$/,'From');
  const to=key.endsWith('To') ? key : key.replace(/From$/,'To');
  const next={...filters,[key]:value};
  if(next[from]&&next[to]&&next[from]>next[to]) next[key===from?to:from]='';
  return next;
}

// Queue views that imply a specific status cannot keep a contradictory hidden filter.
export function toggleQueueFlag(filters, key, enabled) {
  const next = {...filters, [key]:enabled};
  if (enabled && key === 'investigationBacklogOnly') {
    next.longWaitingOnly = false;
    next.reopenedOnly = false;
    next.status = 'New';
  }
  if (enabled && key === 'reopenedOnly' && (next.investigationBacklogOnly || next.status === 'New')) {
    next.investigationBacklogOnly = false;
    next.status = '';
  }
  if (enabled && key === 'longWaitingOnly') {
    next.investigationBacklogOnly = false;
    if (next.status !== 'Waiting for operator') next.status = '';
  }
  if (enabled && ['openOnly','staleOnly'].includes(key) && next.status === 'Resolved') next.status = '';
  return next;
}
export function availableQueueStatuses(filters) {
  if (filters.longWaitingOnly) return ['Waiting for operator'];
  if (filters.investigationBacklogOnly) return ['New'];
  if (filters.reopenedOnly) return STATES.filter(status => status !== 'New' && (!(filters.openOnly || filters.staleOnly) || status !== 'Resolved'));
  if (filters.openOnly || filters.staleOnly) return STATES.filter(status => status !== 'Resolved');
  return STATES;
}

export function changeQueueStatus(filters, status) {
  return {...filters, status,
    investigationBacklogOnly: status === 'New' && filters.investigationBacklogOnly,
    longWaitingOnly: status === 'Waiting for operator' && filters.longWaitingOnly,
    reopenedOnly: status !== 'New' && filters.reopenedOnly};
}

export function waitingForInvestigation(ticket, now=Date.now(), minimumHours=4) {
  return ticket.status === 'New' && openAgeHours(ticket, now) >= minimumHours;
}

// Prevent a stale tab from knowingly replacing another tab's saved data.
// localStorage does not offer an atomic compare-and-set; this is best effort.
export function persistTicketsIfUnchanged(storage, expectedRaw, tickets) {
  try {
    if (storage.getItem(STORAGE_KEY) !== expectedRaw) return { status: 'conflict' };
    const raw = JSON.stringify(tickets);
    storage.setItem(STORAGE_KEY, raw);
    return { status: 'saved', raw };
  } catch {
    return { status: 'unavailable' };
  }
}

// Display the same UTC date used by the queue's date filters.
export function formatEventUtc(at) {
  return new Date(at).toISOString().slice(0,19).replace('T',' ') + ' UTC'
}

// Creation drafts are intentionally never persisted; a failed final-record save
// also leaves the last saved array unchanged, so both can warn before leaving.
// Keep incident form drafts keyed by ticket ID, even while a filter hides a card.
// Null edit fields mean use the current saved value; an empty title or details
// field is a real unfinished edit and must not be mistaken for a missing draft.
export const emptyNoteDraft = Object.freeze({
  progress: '', support: '', choice: '',
  issueTitle: null, issueDetails: null, routeArea: null, routeSeverity: null
});
export function updateNoteDraft(drafts, ticketId, field, value) {
  const editable = ['issueTitle','issueDetails','routeArea','routeSeverity'].includes(field);
  if ((!editable && !['progress','support','choice'].includes(field)) ||
      (typeof value !== 'string' && !(editable && value === null))) {
    throw Error('Invalid incident form draft.');
  }
  const existing = drafts.get(ticketId) ?? emptyNoteDraft;
  if (existing[field] === value) return drafts;
  const next = new Map(drafts);
  const updated = {...existing, [field]: value};
  if (Object.keys(emptyNoteDraft).every(key => updated[key] === emptyNoteDraft[key])) next.delete(ticketId);
  else next.set(ticketId, updated);
  return next;
}

export function hasUnsavedTicketWork(tickets, savedTickets, form, emptyForm, noteDrafts = new Map()) {
  return noteDrafts.size > 0 || tickets !== savedTickets || ['title','details','area','severity'].some(key=>form[key]!==emptyForm[key]);
}

export function warnBeforeLeaving(target) {
  const handler = event => { event.preventDefault(); event.returnValue = true; };
  target.addEventListener('beforeunload',handler);
  return ()=>target.removeEventListener('beforeunload',handler);
}
