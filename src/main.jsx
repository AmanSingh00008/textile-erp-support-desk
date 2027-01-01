import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { updateNoteDraft, emptyNoteDraft, openPhaseHours, currentOpenHours, totalOpenHours, sortTotalOpenLongest, sortCurrentOpenOldest, sortCurrentWaitingOldest, AREAS, TEAMS, assignTicket, SEVERITIES, STATES, FLOW, createTicket, appendTicketNote, reviseTicket, rerouteTicket, transitionTicket, filterTickets, prioritizeTickets, mostRecentlyUpdated, sortByCreated, isStale, waitingRequest, summarize, openByArea, teamWorkload, openBySeverity, restoreTickets, persistTicketsIfUnchanged, seedTickets, latestResolution, openAgeHours, followUpCount, filterByUpdateDate, countReopens, resolutionDurationHours, waitingAgeHours, countByStatus, prioritizeOldestTickets, waitingOverHours, firstInvestigationHours, unresolvedUnassigned, adjustDateRange, toggleQueueFlag, changeQueueStatus, availableQueueStatuses, waitingForInvestigation, formatEventUtc, hasUnsavedTicketWork, warnBeforeLeaving } from './tickets.js'
import { teamWorkloadCsv, openPhaseCsv, downloadText, queueCsv, historyCsv, resolutionCsv, makeBackup, parseBackup, previewTicketImport, missingTickets, investigationCsv, waitingCsv, openWorkloadCsv } from './exports.js'
import './style.css'

const emptyForm = { title: '', details: '', area: 'Production', severity: 'Medium' }
const defaults = { query: '', status: '', severity: '', area: '', team: '', searchHistory: false, createdFrom: '', createdTo: '', updatedFrom: '', updatedTo: '', reopenedOnly: false, longWaitingOnly:false, investigationBacklogOnly:false, openOnly: false, staleOnly: false, sort: 'newest' }
function Status({ message }) {
  return <div className="feedback" role="status">{message}</div>
}
function Ticket({ ticket, onAdvance, now, noteDraft, onNoteDraft }) {
  const note = noteDraft.progress
  const setNote = value => onNoteDraft(ticket.id, 'progress', value)
  const [error, setError] = useState('')
  const [newestHistory, setNewestHistory] = useState(false)
  const choice = noteDraft.choice
  const setChoice = value => onNoteDraft(ticket.id, 'choice', value)
  const options = FLOW[ticket.status]
  const next = options.includes(choice) ? choice : options[0]
  const pendingRequest = waitingRequest(ticket)
  const resolution = latestResolution(ticket)
  const phases = openPhaseHours(ticket, now)
  const noteRequired = next === 'Resolved' || next === 'Waiting for operator'
  function submit(event) {
    event.preventDefault()
    try {
      onAdvance(transitionTicket(ticket, next, note, new Date().toISOString()))
      setChoice('')
      setNote('')
      setError('')
    } catch (problem) {
      setError(problem.message)
    }
  }
  return <article className="ticket">
    <div className="ticket-top"><span className="mono">{ticket.id} · {ticket.area}</span><span className={`badge ${ticket.severity.toLowerCase()}`}>{ticket.severity}</span></div>
    <h3>{ticket.title}</h3>
    <p>{ticket.details}</p>
    {ticket.status !== 'Resolved' && <details key={ticket.title + ':issue:' + ticket.details}><summary>Edit issue wording</summary>
      <form className="transition" onSubmit={event => {
        event.preventDefault()
        try {
          const updated = reviseTicket(ticket, { title: noteDraft.issueTitle ?? ticket.title, details: noteDraft.issueDetails ?? ticket.details }, new Date().toISOString())
          if (updated !== ticket) onAdvance(updated, 'Issue wording updated')
          onNoteDraft(ticket.id, 'issueTitle', null)
          onNoteDraft(ticket.id, 'issueDetails', null)
          setError('')
        } catch (problem) { setError(problem.message) }
      }}>
        <label>Issue title<input name="issueTitle" value={noteDraft.issueTitle ?? ticket.title} onChange={event=>onNoteDraft(ticket.id,'issueTitle',event.target.value===ticket.title ? null : event.target.value)} required minLength={5} maxLength={80} /></label>
        <label>Issue details<textarea name="issueDetails" value={noteDraft.issueDetails ?? ticket.details} onChange={event=>onNoteDraft(ticket.id,'issueDetails',event.target.value===ticket.details ? null : event.target.value)} required minLength={10} maxLength={500} rows={3} /></label>
        <button type="submit">Save issue wording</button>
        <button type="button" className="secondary" onClick={()=>{onNoteDraft(ticket.id,'issueTitle',null);onNoteDraft(ticket.id,'issueDetails',null);setError('')}}>Discard wording draft</button>
      </form>
    </details>}
    <p className="subtle ticket-dates">
      Created <time dateTime={ticket.history[0].at}>{formatEventUtc(ticket.history[0].at)}</time>
      {' · Updated '}<time dateTime={ticket.history.at(-1).at}>{formatEventUtc(ticket.history.at(-1).at)}</time>
    </p>
    {ticket.status !== 'Resolved' && <p className="subtle">Open for {Math.floor(openAgeHours(ticket, now))} hours since creation</p>}
    {ticket.status !== 'Resolved' && countReopens(ticket) > 0 && <p className="subtle">Current open episode: {Math.floor(currentOpenHours(ticket, now))} hours since last reopening</p>}
    {countReopens(ticket) > 0 && <p className="subtle">Total open episode time: {totalOpenHours(ticket, now).toFixed(1)} hours (excluding time resolved)</p>}
    <p className="subtle">Elapsed open phases: {phases.New.toFixed(1)}h new · {phases.Investigating.toFixed(1)}h investigating · {phases['Waiting for operator'].toFixed(1)}h waiting for operator (not staff working hours)</p>
    {isStale(ticket, now) && <p className="stale">No update in 24 hours</p>}
    <p className="subtle">First investigation: {firstInvestigationHours(ticket) === null ? "Not started" : firstInvestigationHours(ticket).toFixed(1) + " hours from creation"}</p>
    <p className="state">Status: <strong>{ticket.status}</strong>{countReopens(ticket) > 0 && <span> · Reopened {countReopens(ticket)} time(s)</span>}</p>
    {pendingRequest && <p className="operator-request"><strong>Waiting for:</strong> {pendingRequest.note}<br/><small>Requested <time dateTime={pendingRequest.at}>{formatEventUtc(pendingRequest.at)}</time>{' · ' + Math.floor(waitingAgeHours(ticket,now)) + ' hours waiting'}</small></p>}
    {resolution && <p className="operator-request"><strong>Resolution:</strong> {resolution.note}<br/><small>Resolved <time dateTime={resolution.at}>{formatEventUtc(resolution.at)}</time>{resolutionDurationHours(ticket) !== null && ' · ' + resolutionDurationHours(ticket).toFixed(1) + ' hours since creation'}</small></p>}
    <details><summary>History ({ticket.history.length})</summary><label className="toggle"><input type="checkbox" checked={newestHistory} onChange={event => setNewestHistory(event.target.checked)} /> Latest events first</label><ol className="history">{(newestHistory ? [...ticket.history].reverse() : ticket.history).map((entry, index) => <li key={newestHistory ? ticket.history.length - index - 1 : index}><time dateTime={entry.at}>{formatEventUtc(entry.at)}</time><strong>{entry.action}</strong>{entry.note && <span>{entry.note}</span>}</li>)}</ol></details>
    <label>Assigned team<select value={ticket.team ?? ''} onChange={event => {
      try {
        const updated = assignTicket(ticket, event.target.value, new Date().toISOString())
        if (updated !== ticket) onAdvance(updated, 'Assignment updated')
        setError('')
      } catch (problem) { setError(problem.message) }
    }}><option value="">Unassigned</option>{TEAMS.map(team => <option key={team}>{team}</option>)}</select></label>
    <details><summary>Update routing</summary>
      <form className="transition" onSubmit={event => {
        event.preventDefault()
        try {
          const updated = rerouteTicket(ticket, noteDraft.routeArea ?? ticket.area, noteDraft.routeSeverity ?? ticket.severity, new Date().toISOString())
          if (updated !== ticket) onAdvance(updated, 'Routing updated')
          onNoteDraft(ticket.id, 'routeArea', null)
          onNoteDraft(ticket.id, 'routeSeverity', null)
          setError('')
        } catch (problem) { setError(problem.message) }
      }}>
        <label>New area<select name="routeArea" value={noteDraft.routeArea ?? ticket.area} onChange={event=>onNoteDraft(ticket.id,'routeArea',event.target.value===ticket.area ? null : event.target.value)}>{AREAS.map(area => <option key={area}>{area}</option>)}</select></label>
        <label>New severity<select name="routeSeverity" value={noteDraft.routeSeverity ?? ticket.severity} onChange={event=>onNoteDraft(ticket.id,'routeSeverity',event.target.value===ticket.severity ? null : event.target.value)}>{SEVERITIES.map(level => <option key={level}>{level}</option>)}</select></label>
        <button>Save routing</button>
        <button type="button" className="secondary" onClick={()=>{onNoteDraft(ticket.id,'routeArea',null);onNoteDraft(ticket.id,'routeSeverity',null);setError('')}}>Discard routing draft</button>
      </form>
    </details>
    <details><summary>Add support note</summary>
      <form className="transition" onSubmit={event => {
        event.preventDefault()
        try { onAdvance(appendTicketNote(ticket, noteDraft.support, new Date().toISOString()), 'Note added'); onNoteDraft(ticket.id, 'support', ''); setError('') }
        catch (problem) { setError(problem.message) }
      }}><label>Support note<input name="supportNote" required minLength={5} maxLength={240} value={noteDraft.support} onChange={event=>onNoteDraft(ticket.id,'support',event.target.value)} /></label><button>Add note</button></form>
    </details>
    <form className="transition" onSubmit={submit}>
      {options.length > 1 && <label>Next status<select value={next} onChange={event => setChoice(event.target.value)}>{options.map(status => <option key={status}>{status}</option>)}</select></label>}
      <label> {next === 'Resolved' ? 'Resolution note (required)' : noteRequired ? 'Information needed (required)' : 'Progress note (optional)'}
        <input value={note} onChange={event => setNote(event.target.value)} maxLength={240} required={noteRequired} />
      </label>
      <button type="submit">{ticket.status === 'Resolved' ? 'Reopen ticket' : next === 'Resolved' ? 'Resolve ticket' : next === 'Waiting for operator' ? 'Wait for operator' : ticket.status === 'Waiting for operator' ? 'Resume investigation' : 'Start investigation'}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </article>
}
function App() {
  const [restored] = useState(() => restoreTickets({ getItem: key => window.localStorage.getItem(key) }, seedTickets))
  const [tickets, setTickets] = useState(restored.tickets)
  const [form, setForm] = useState(emptyForm)
  const [noteDrafts, setNoteDrafts] = useState(()=>new Map())
  const editNoteDraft = (id, field, value) => setNoteDrafts(current=>updateNoteDraft(current,id,field,value))
  const [now, setNow] = useState(Date.now)
  const [filters, setFilters] = useState(defaults)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [importError, setImportError] = useState('')
  const [incoming, setIncoming] = useState(null)
  const [readingBackup, setReadingBackup] = useState(false)
  const [storageError, setStorageError] = useState('')
  const expectedStorage = useRef(restored.raw)
  const storageConflict = useRef(false)
  const initialOrSaved = useRef(restored.tickets)
  useEffect(() => {
    if (!restored.canSave || storageConflict.current || tickets === initialOrSaved.current) return
    try {
      const result = persistTicketsIfUnchanged(window.localStorage, expectedStorage.current, tickets)
      if (result.status === 'conflict') {
        storageConflict.current = true
        setStorageError('conflict')
      } else if (result.status === 'saved') {
        expectedStorage.current = result.raw
        initialOrSaved.current = tickets
        setStorageError('')
      } else setStorageError('unavailable')
    } catch { setStorageError('unavailable') }
  }, [tickets, restored.canSave])
  useEffect(() => {
    if (!hasUnsavedTicketWork(tickets, initialOrSaved.current, form, emptyForm, noteDrafts)) return;
    return warnBeforeLeaving(window);
  }, [tickets, form, noteDrafts]);
  function add(event) {
    event.preventDefault()
    try {
      const id = `TX-${Array.from(crypto.getRandomValues(new Uint8Array(5)), byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`
      const ticket = createTicket(form, { id, at: new Date().toISOString() })
      setTickets(current => [ticket, ...current])
      setForm(emptyForm)
      setFilters(defaults)
      setError('')
      setFeedback(`Created ${ticket.id}.`)
    } catch (problem) {
      setError(problem.message)
      setFeedback('')
    }
  }
  function advance(updated, message) {
    setTickets(current => current.map(ticket => ticket.id === updated.id ? updated : ticket))
    setFeedback(message ? `${updated.id}: ${message}.` : `${updated.id} is now ${updated.status.toLowerCase()}.`)
  }
  async function readBackup(event) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    setIncoming(null)
    setImportError('')
    if (!file) return
    setReadingBackup(true)
    try {
      if (file.size > 1_000_000) throw new Error('Backup is too large (1 MB limit).')
      setIncoming(parseBackup(await file.text()))
    } catch (problem) { setImportError(problem.message) }
    finally { setReadingBackup(false) }
  }
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const interval = window.setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const importPreview = incoming ? previewTicketImport(tickets,incoming) : null
  const additions = importPreview?.additions.length ?? 0
  const kpis = summarize(tickets)
  const filtered = filterByUpdateDate(filterTickets(tickets, { ...filters, now }), filters.updatedFrom, filters.updatedTo).filter(ticket => (!filters.investigationBacklogOnly || waitingForInvestigation(ticket,now)) && (!filters.reopenedOnly || countReopens(ticket) > 0) && (!filters.longWaitingOnly || waitingOverHours(ticket,24,now)))
  const shown = filters.sort === 'totalOpenLongest' ? sortTotalOpenLongest(filtered,now) : filters.sort === 'waitingOldest' ? sortCurrentWaitingOldest(filtered) : filters.sort === 'openCycleOldest' ? sortCurrentOpenOldest(filtered) : filters.sort === 'priorityOldest' ? prioritizeOldestTickets(filtered) : filters.sort === 'priority' ? prioritizeTickets(filtered) : ['recent', 'leastRecent'].includes(filters.sort) ? mostRecentlyUpdated(filtered, filters.sort === 'leastRecent') : sortByCreated(filtered, filters.sort === 'oldest')
  const update = (setter, name) => event => setter(current => ({ ...current, [name]: event.target.value }))
  return <>
    <header><div className="shell masthead"><p className="eyebrow">Plant operations / service desk</p><h1>Textile ERP Support Desk</h1><p>Log production, stock and dispatch issues. Track how each incident gets resolved.</p><span className="demo">Portfolio demo · synthetic data only</span></div></header>
    <main className="shell">
      <dl className="kpis">
        <div><dt>Open tickets</dt><dd>{kpis.open}</dd></div>
        <div><dt>Critical open</dt><dd>{kpis.critical}</dd></div>
        <div><dt>Waiting on operator</dt><dd><button type="button" className="secondary" onClick={()=>setFilters({...defaults,status:"Waiting for operator",sort:"waitingOldest"})}>{kpis.waiting}</button></dd></div>
        <div><dt>Resolved</dt><dd>{kpis.resolved}</dd></div>
        <div><dt>Unassigned open</dt><dd><button type="button" className="secondary" onClick={()=>setFilters({...defaults,openOnly:true,team:"Unassigned"})}>{unresolvedUnassigned(tickets).length}</button></dd></div>
        <div><dt>New incidents ≥4h</dt><dd><button type="button" className="secondary" onClick={()=>setFilters({...defaults,investigationBacklogOnly:true,status:"New",sort:"oldest"})}>{tickets.filter(ticket=>waitingForInvestigation(ticket,now)).length}</button></dd></div>
        <div><dt>Needs follow-up</dt><dd><button type="button" className="secondary" onClick={() => setFilters({...defaults, staleOnly:true})}>{followUpCount(tickets, now)}</button></dd></div>
      </dl>
      {!restored.canSave && <p className="error" role="alert">Some saved tickets could not be restored safely. The original browser data is unchanged; updates in this session will not be saved. Export the visible recovered records if needed.</p>}
      {storageError === 'conflict' && <p className="error" role="alert">Saved tickets changed in another tab. This session will not overwrite them. Export your unsaved tickets if needed, then reload to use the latest saved records.</p>}
      {storageError === 'unavailable' && <p className="error" role="alert">Browser storage is unavailable. Changes will be lost on reload.</p>}
      <Status message={feedback} />
      <div className="columns">
        <section aria-labelledby="new-title" className="surface new">
          <h2 id="new-title">Log an issue</h2>
          <p className="subtle">Use fictional lots and locations only.</p>
          <form className="create" onSubmit={add}>
            <label>Title<input value={form.title} onChange={update(setForm, 'title')} placeholder="Example: Stock report is delayed" required minLength={5} maxLength={80} /></label>
            <label>Plant area<select value={form.area} onChange={update(setForm, 'area')}>{AREAS.map(area => <option key={area}>{area}</option>)}</select></label>
            <label>Severity<select value={form.severity} onChange={update(setForm, 'severity')}>{SEVERITIES.map(severity => <option key={severity}>{severity}</option>)}</select></label>
            <label>Issue details<textarea value={form.details} onChange={update(setForm, 'details')} rows={4} required minLength={10} maxLength={500} /></label>
            {error && <p className="error" role="alert">{error}</p>}
            <button type="submit">Create ticket</button>
          </form>
        </section>
        <section aria-labelledby="queue-title" className="queue">
          <div className="surface backup"><h2>Local backups</h2><p className="subtle">Fictional ticket data only. No files leave this browser.</p>
            <button type="button" className="secondary" onClick={() => downloadText('erp-ticket-backup.json', makeBackup(tickets), 'application/json')}>Download all tickets (JSON)</button>
            <label>Preview a JSON backup<input type="file" accept=".json,application/json" disabled={readingBackup || incoming !== null} onChange={readBackup} /></label>
            {readingBackup && <p role="status">Reading backup…</p>}
            {importError && <p role="alert" className="error">{importError}</p>}
            {incoming && <div><p role="status">{additions} new tickets; {importPreview.identical.length} identical records; {importPreview.conflicts.length} conflicting existing ticket IDs will be skipped.</p>
              {importPreview.conflicts.length > 0 && <details><summary>Conflicting IDs (current ticket history will be preserved)</summary><ul>{importPreview.conflicts.map(id => <li key={id}>{id}</li>)}</ul></details>}
              <button type="button" disabled={!additions} onClick={() => {
                setTickets(current => [...current, ...missingTickets(current,incoming)])
                setIncoming(null)
                setFeedback(`Imported ${additions} new tickets.`)
              }}>Import new tickets</button>
              <button type="button" className="secondary" onClick={() => setIncoming(null)}>Cancel import</button>
            </div>}
          </div>
          <details className="surface workload"><summary>Tickets by status</summary><ul>{Object.entries(countByStatus(tickets)).map(([status,count])=><li key={status}><button type="button" className="secondary" onClick={()=>setFilters({...defaults,status})}>{status}: {count}</button></li>)}</ul></details>
          <details className="surface workload"><summary>Open tickets by plant area</summary>
            <ul>{Object.entries(openByArea(tickets)).map(([area, count]) => <li key={area}><button type="button" className="secondary" onClick={() => setFilters({...defaults, area, openOnly:true})}>{area}: {count}</button></li>)}</ul>
          </details>
          <details className="surface workload"><summary>Open tickets by support team</summary>
            <p className="subtle">All incidents, regardless of queue filters. Critical, waiting and follow-up counts can overlap.</p>
            {teamWorkload(tickets,now).map(row => <div key={row.team}>
              <h3>{row.team}</h3>
              <ul>
                <li><button type="button" className="secondary" aria-label={row.team+' open: '+row.open} onClick={()=>setFilters({...defaults,team:row.team,openOnly:true})}>Open: {row.open}</button></li>
                <li><button type="button" className="secondary" aria-label={row.team+' critical open: '+row.critical} onClick={()=>setFilters({...defaults,team:row.team,openOnly:true,severity:'Critical'})}>Critical: {row.critical}</button></li>
                <li><button type="button" className="secondary" aria-label={row.team+' waiting for operator: '+row.waiting} onClick={()=>setFilters({...defaults,team:row.team,status:'Waiting for operator',sort:'waitingOldest'})}>Waiting: {row.waiting}</button></li>
                <li><button type="button" className="secondary" aria-label={row.team+' needs follow-up: '+row.followUp} onClick={()=>setFilters({...defaults,team:row.team,staleOnly:true})}>Needs follow-up: {row.followUp}</button></li>
              </ul>
            </div>)}
            <button type="button" className="secondary" onClick={()=>downloadText('erp-team-workload.csv',teamWorkloadCsv(tickets,now),'text/csv;charset=utf-8')}>Download all-team workload counts (CSV)</button>
          </details>
          <details className="surface workload"><summary>Open tickets by severity</summary>
            <ul>{Object.entries(openBySeverity(tickets)).reverse().map(([severity,count]) => <li key={severity}><button type="button" className="secondary" onClick={() => setFilters({...defaults, severity, openOnly:true})}>{severity}: {count}</button></li>)}</ul>
          </details>
          <div className="surface filters">
            <h2 id="queue-title">Incident queue</h2>
            <div className="controls">
              <label>Search<input type="search" value={filters.query} onChange={update(setFilters, 'query')} placeholder="ID, words, area, status or team" /></label>
              <label>Plant area<select value={filters.area} onChange={update(setFilters, 'area')}><option value="">All areas</option>{AREAS.map(area => <option key={area}>{area}</option>)}</select></label>
              <label>Support team<select value={filters.team} onChange={update(setFilters, 'team')}><option value="">All teams</option><option>Unassigned</option>{TEAMS.map(team => <option key={team}>{team}</option>)}</select></label>
              <label>Status<select value={filters.status} onChange={event=>setFilters(current=>changeQueueStatus(current,event.target.value))}><option value="">All statuses</option>{availableQueueStatuses(filters).map(status => <option key={status}>{status}</option>)}</select></label>
              <label>Severity<select value={filters.severity} onChange={update(setFilters, 'severity')}><option value="">All severities</option>{SEVERITIES.map(severity => <option key={severity}>{severity}</option>)}</select></label>
              <label>Created from (UTC)<input type="date" value={filters.createdFrom} max={filters.createdTo || undefined} onChange={event => setFilters(current => ({...current, createdFrom:event.target.value, createdTo: current.createdTo && event.target.value > current.createdTo ? '' : current.createdTo}))} /></label>
              <label>Created through (UTC)<input type="date" value={filters.createdTo} min={filters.createdFrom || undefined} onChange={event => setFilters(current => ({...current, createdTo:event.target.value, createdFrom: event.target.value && current.createdFrom > event.target.value ? '' : current.createdFrom}))} /></label>
            <label>Updated from (UTC)<input type="date" value={filters.updatedFrom} max={filters.updatedTo || undefined} onChange={event=>setFilters(current=>adjustDateRange(current,'updatedFrom',event.target.value))} /></label>
              <label>Updated through (UTC)<input type="date" value={filters.updatedTo} min={filters.updatedFrom || undefined} onChange={event=>setFilters(current=>adjustDateRange(current,'updatedTo',event.target.value))} /></label>
            </div>
            <label className="toggle"><input type="checkbox" checked={filters.searchHistory} onChange={event => setFilters(current => ({...current, searchHistory: event.target.checked}))} /> Include incident history in search</label>
            <label className="toggle"><input type="checkbox" checked={filters.openOnly} onChange={event => setFilters(current => toggleQueueFlag(current,'openOnly',event.target.checked))} /> Open tickets only</label>
            <label className="toggle"><input type="checkbox" checked={filters.longWaitingOnly} onChange={event=>setFilters(current=>toggleQueueFlag(current,'longWaitingOnly',event.target.checked))}/> Waiting on operator for at least 24 hours</label>
            <label className="toggle"><input type="checkbox" checked={filters.investigationBacklogOnly} onChange={event=>setFilters(current=>toggleQueueFlag(current,'investigationBacklogOnly',event.target.checked))}/> New incidents awaiting investigation for at least 4 hours</label>
            <label className="toggle"><input type="checkbox" checked={filters.reopenedOnly} onChange={event => setFilters(current=>toggleQueueFlag(current,'reopenedOnly',event.target.checked))}/> Reopened incidents only</label>
            <label className="toggle"><input type="checkbox" checked={filters.staleOnly} onChange={event => setFilters(current => toggleQueueFlag(current,'staleOnly',event.target.checked))} /> Needs follow-up</label>
            <label>Sort queue<select value={filters.sort} onChange={update(setFilters, 'sort')}><option value="newest">Newest first</option><option value="oldest">Oldest created first</option><option value="recent">Recently updated</option><option value="leastRecent">Least recently updated</option><option value="priority">Open and highest severity first</option><option value="priorityOldest">Highest severity, oldest first</option><option value="openCycleOldest">Oldest current open episode</option><option value="totalOpenLongest">Longest cumulative open time</option><option value="waitingOldest">Oldest current operator request</option></select></label>
            {Object.keys(defaults).some(key => filters[key] !== defaults[key]) && <button type="button" className="secondary" onClick={() => setFilters(defaults)}>Clear queue controls</button>}
            <button type="button" className="secondary" disabled={!shown.length} onClick={() => downloadText('erp-queue.csv', queueCsv(shown), 'text/csv;charset=utf-8')}>Download filtered CSV</button>
            <button type="button" className="secondary" disabled={!shown.length} onClick={() => downloadText('erp-history.csv', historyCsv(shown), 'text/csv;charset=utf-8')}>Download filtered incident history CSV</button>
            <button type="button" className="secondary" disabled={!shown.some(ticket=>latestResolution(ticket))} onClick={()=>downloadText("erp-resolutions.csv",resolutionCsv(shown),"text/csv;charset=utf-8")}>Download visible resolution metrics CSV</button>
            <button type="button" className="secondary" disabled={!shown.length} onClick={()=>downloadText("erp-first-investigation.csv",investigationCsv(shown),"text/csv;charset=utf-8")}>Download first investigation metrics CSV</button>
            <button type="button" className="secondary" disabled={!shown.some(ticket=>waitingRequest(ticket))} onClick={()=>downloadText("erp-waiting.csv",waitingCsv(shown,now),"text/csv;charset=utf-8")}>Download current waiting metrics CSV</button>
            <button type="button" className="secondary" disabled={!shown.some(ticket=>ticket.status!=='Resolved')} onClick={()=>downloadText("erp-open-workload.csv",openWorkloadCsv(shown,now),"text/csv;charset=utf-8")}>Download open workload and follow-up CSV</button>
            <button type="button" className="secondary" disabled={!shown.length} onClick={()=>downloadText("erp-open-phases.csv",openPhaseCsv(shown,now),"text/csv;charset=utf-8")}>Download visible phase duration CSV</button>
            <p className="subtle count" role="status">{shown.length} of {tickets.length} tickets</p>
          </div>
          {noteDrafts.size > 0 && <div className="surface"><p role="status">Unsaved incident form drafts on {noteDrafts.size} incident(s), including filtered incidents. They remain in this session until submitted or discarded.</p><button type="button" className="secondary" onClick={()=>setNoteDrafts(new Map())}>Discard all unsaved incident form drafts</button></div>}
          {shown.length ? shown.map(ticket => <Ticket key={ticket.id} ticket={ticket} onAdvance={advance} now={now} noteDraft={noteDrafts.get(ticket.id) ?? emptyNoteDraft} onNoteDraft={editNoteDraft} />) : <p className="surface">{tickets.length ? 'No tickets match these filters.' : 'No tickets yet. Log a fictional issue to get started.'}</p>}
        </section>
      </div>
    </main>
  </>
}
createRoot(document.getElementById('root')).render(<App />)
