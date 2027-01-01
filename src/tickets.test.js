import test from 'node:test'
import assert from 'node:assert/strict'
import { STORAGE_KEY, createTicket, transitionTicket, filterTickets, prioritizeTickets, loadTickets, restoreTickets, summarize, seedTickets, appendTicketNote, reviseTicket, rerouteTicket, assignTicket, mostRecentlyUpdated, sortByCreated, isStale, openByArea, openByTeam, openBySeverity, waitingRequest } from './tickets.js'
import { latestResolution, openAgeHours, followUpCount, filterByUpdateDate, countReopens, resolutionDurationHours, waitingAgeHours } from './tickets.js'

const time = '2026-12-13T12:00:00Z'
const fields = { title: '  Roll label printer stalled ', details: ' A fictional lot cannot be printed. ', area: 'Dispatch', severity: 'Critical' }
const fresh = () => createTicket(fields, { id: 'TX-ABC', at: time })

test('creation cleans fields and logs a new incident with its timestamp', () => {
  const initial = fresh()
  assert.equal(initial.title, 'Roll label printer stalled')
  assert.equal(initial.details, 'A fictional lot cannot be printed.')
  assert.equal(initial.status, 'New')
  assert.deepEqual(initial.history, [{ at: time, action: 'Ticket created' }])
})
test('creation rejects empty, out-of-bounds and invalid enum input', () => {
  for (const invalid of [{ title: '  ' }, { title: 'x'.repeat(81) }, { details: 'x' }, { area: 'Billing' }, { severity: 'Sev-0' }]) {
    assert.throws(() => createTicket({ ...fields, ...invalid }, { id: 'TX-ABC', at: time }))
  }
})
test('resolution cannot skip investigation or omit an actionable note', () => {
  const initial = fresh()
  assert.throws(() => transitionTicket(initial, 'Resolved', 'Fixed printer', time), /not allowed/)
  const investigating = transitionTicket(initial, 'Investigating', '', time)
  assert.throws(() => transitionTicket(investigating, 'Resolved', '   ', time), /resolution note/)
  assert.throws(() => transitionTicket(investigating, 'Resolved', 'x'.repeat(241), time), /240/)
})
test('reopening keeps a full independent history', () => {
  const initial = fresh()
  const investigating = transitionTicket(initial, 'Investigating', '', time)
  const resolved = transitionTicket(investigating, 'Resolved', 'Printer queue reset.', time)
  const reopened = transitionTicket(resolved, 'Investigating', 'Issue returned.', time)
  assert.equal(reopened.status, 'Investigating')
  assert.equal(initial.history.length, 1)
  assert.equal(reopened.history.length, 4)
  assert.equal(reopened.history[2].note, 'Printer queue reset.')
  assert.equal(reopened.history[3].action, 'Resolved → Investigating')
})
test('queue filters combine case-insensitive keyword, status and severity', () => {
  assert.deepEqual(filterTickets(seedTickets, { query: ' DISPATCH ', status: 'New', severity: 'Critical' }).map(t => t.id), ['TX-104'])
  assert.deepEqual(filterTickets(seedTickets, { query: 'TX-104', status: 'Resolved' }), [])
})
test('KPIs count critical only when open', () => {
  const criticalResolved = transitionTicket(transitionTicket(fresh(), 'Investigating', '', time), 'Resolved', 'Printer queue repaired.', time)
  assert.deepEqual(summarize([...seedTickets, criticalResolved]), { open: 2, critical: 1, waiting: 0, resolved: 2 })
})
test('storage reload handles valid payloads, corruption and denied access', () => {
  const stored = { getItem(key) { assert.equal(key, STORAGE_KEY); return JSON.stringify([fresh()]) } }
  assert.deepEqual(loadTickets(stored, seedTickets), [fresh()])
  for (const payload of [null, '{', '[{"id":"TX-104"}]']) assert.equal(loadTickets({ getItem: () => payload }, seedTickets), seedTickets)
  assert.equal(loadTickets({ getItem() { throw Error('denied') } }, seedTickets), seedTickets)
  assert.deepEqual(loadTickets({ getItem: () => '[]' }, seedTickets), [])
})

test('waiting records a request and must resume before resolution', () => {
  const active = transitionTicket(fresh(), 'Investigating', '', time)
  assert.throws(() => transitionTicket(active, 'Waiting for operator', '', time), /information/)
  const waiting = transitionTicket(active, 'Waiting for operator', 'Need the lot ID', time)
  assert.equal(waiting.history.at(-1).note, 'Need the lot ID')
  assert.throws(() => transitionTicket(waiting, 'Resolved', 'Fixed it', time), /not allowed/)
  assert.equal(transitionTicket(waiting, 'Investigating', 'Lot received', time).status, 'Investigating')
})

test('plant area filter combines with severity', () => {
  assert.deepEqual(filterTickets(seedTickets, { area: 'Dispatch', severity: 'Critical' }).map(t => t.id), ['TX-104'])
  assert.deepEqual(filterTickets(seedTickets, { area: 'Inventory', severity: 'Critical' }), [])
})

test('priority sort places open critical above low and resolved, without mutation', () => {
  const low = { ...fresh(), id: 'TX-LOW', severity: 'Low' }
  const resolved = { ...fresh(), status: 'Resolved', id: 'TX-DONE' }
  const queue = [resolved, low, fresh()]
  assert.deepEqual(prioritizeTickets(queue).map(t => t.id), ['TX-ABC', 'TX-LOW', 'TX-DONE'])
  assert.equal(queue[0], resolved)
})

test('tickets waiting for an operator still count as open and critical', () => {
  const waiting = transitionTicket(transitionTicket(fresh(), 'Investigating', '', time), 'Waiting for operator', 'Need lot ID', time)
  assert.deepEqual(summarize([waiting]), { open: 1, critical: 1, waiting: 1, resolved: 0 })
})

test('reload keeps the first occurrence of a duplicate ticket ID', () => {
  const original = fresh()
  const duplicate = { ...original, title: 'Duplicate identifier' }
  const other = { ...original, id: 'TX-OTHER' }
  const store = { getItem: () => JSON.stringify([original, duplicate, other]) }
  assert.deepEqual(loadTickets(store, seedTickets), [original, other])
})

test('a support note preserves status and is validated', () => {
 const t=fresh()
 assert.throws(() => appendTicketNote(t,'  ',time))
 const next=appendTicketNote(t,'  Check label queue  ',time)
 assert.equal(next.status,t.status)
 assert.equal(next.history.at(-1).note,'Check label queue')
 assert.equal(t.history.length,1)
})

test('routing validates choices and records changes without duplicating no-ops', () => {
 const t=fresh()
 assert.equal(rerouteTicket(t,t.area,t.severity,time),t)
 assert.throws(() => rerouteTicket(t,'Other','Low',time))
 const updated=rerouteTicket(t,'Quality','High',time)
 assert.equal(updated.area,'Quality')
 assert.match(updated.history.at(-1).note,/Dispatch.*Quality/)
})

test('team assignment validates and can return to unassigned', () => {
 const t=fresh()
 const owned=assignTicket(t,'Service Desk',time)
 assert.equal(owned.team,'Service Desk')
 assert.throws(() => assignTicket(t,'Unknown',time))
 assert.equal(assignTicket(owned,'',time).history.at(-1).note,'Unassigned')
})

test('team filtering handles old unassigned tickets', () => {
 const old=fresh(), owned=assignTicket({...old,id:'TX-TEAM'},'Service Desk',time)
 assert.deepEqual(filterTickets([old,owned],{team:'Unassigned'}),[old])
 assert.deepEqual(filterTickets([old,owned],{team:'Service Desk'}),[owned])
})

test('open-only includes waiting but excludes resolved', () => {
 const sample={...fresh(),status:'Waiting for operator'}
 assert.deepEqual(filterTickets([sample,{...fresh(),status:'Resolved'}],{openOnly:true}),[sample])
})

test('search can match words across title and area', () => {
 assert.deepEqual(filterTickets(seedTickets,{query:'PRINT  dispatch'}).map(t=>t.id),['TX-104'])
 assert.deepEqual(filterTickets(seedTickets,{query:'print inventory'}),[])
})

test('recent activity sorts by the latest history entry', () => {
 const updated=appendTicketNote(seedTickets[2],'Checked again',time)
 assert.equal(mostRecentlyUpdated([seedTickets[0],updated])[0],updated)
})

test('oldest-first compares creation, not last activity', () => {
 const list=[...seedTickets]
 assert.equal(sortByCreated(list,true)[0].id,'TX-102')
 assert.equal(list[0].id,'TX-104')
})

test('stale status uses the latest update and ignores resolved tickets', () => {
 const nextDay=Date.parse(time)+86400000
 assert.equal(isStale(fresh(),nextDay-1),false)
 assert.equal(isStale(fresh(),nextDay),true)
 assert.equal(isStale({...fresh(),status:'Resolved'},nextDay),false)
})

test('follow-up filter combines with area without counting resolved', () => {
 const now=Date.parse(time)+86400000
 assert.deepEqual(filterTickets([fresh(), {...fresh(),status:'Resolved'}],{staleOnly:true,now,area:'Dispatch'}),[fresh()])
})

test('workload counts waiting tickets and excludes resolved tickets', () => {
 const counts=openByArea(seedTickets)
 assert.equal(counts.Dispatch,1)
 assert.equal(counts.Reporting,0)
 assert.deepEqual(Object.keys(counts),['Production','Inventory','Quality','Dispatch','Reporting'])
})

test('a damaged ticket does not discard other saved records', () => {
 const t=fresh()
 assert.deepEqual(loadTickets({getItem:()=>JSON.stringify([t,{id:'incomplete'}])},seedTickets),[t])
})

test('newest-first includes imported tickets in creation order', () => {
 const restored = {...fresh(),id:'TX-NEWER'}
 assert.equal(sortByCreated([...seedTickets,restored])[0].id,'TX-NEWER')
})

test('search recognizes status, priority and unassigned alongside existing fields', () => {
  const active = transitionTicket(fresh(), 'Investigating', '', time)
  const waiting = transitionTicket(active, 'Waiting for operator', 'Please send sample label.', time)
  const assigned = assignTicket({ ...waiting, id: 'TX-OTHER' }, 'Service Desk', time)
  assert.deepEqual(filterTickets([waiting, assigned], { query: 'critical waiting stalled unassigned' }), [waiting])
  assert.deepEqual(filterTickets([waiting, assigned], { query: 'waiting service desk' }), [assigned])
})

test('team workload shows unassigned open tickets and excludes resolved work', () => {
  const a = assignTicket(fresh(), 'Service Desk', time)
  const b = { ...fresh(), id: 'TX-SECOND' }
  const r = transitionTicket(transitionTicket({ ...a, id: 'TX-THIRD' }, 'Investigating', '', time), 'Resolved', 'Added missing sample', time)
  assert.deepEqual(openByTeam([a, b, r]), { 'Service Desk': 1, 'Application Support': 0, Reporting: 0, Unassigned: 1 })
})

test('sorts least recently updated by last action without mutating queue order', () => {
  const first = fresh()
  const later = appendTicketNote({ ...fresh(), id: 'TX-NEXT' }, 'A later note.', '2026-12-15T12:00:00Z')
  const rows = [later, first]
  assert.deepEqual(mostRecentlyUpdated(rows, true), [first, later])
  assert.deepEqual(rows, [later, first])
})

test('follow-up appears exactly as the shared queue clock crosses 24 hours', () => {
  const open = fresh()
  const boundary = Date.parse(time) + 86400000
  assert.deepEqual(filterTickets([open], { staleOnly: true, now: boundary - 1 }), [])
  assert.deepEqual(filterTickets([open], { staleOnly: true, now: boundary }), [open])
  assert.equal(isStale(open, boundary), true)
})

test('issue wording edits preserve history and routing without changing closed tickets', () => {
  const active = transitionTicket(fresh(), 'Investigating', '', time)
  assert.equal(reviseTicket(active, { title: active.title, details: active.details }, time), active)
  const revised = reviseTicket(active, { title: 'Label preview missing', details: 'The dispatch label appears empty.' }, time)
  assert.equal(revised.status, 'Investigating')
  assert.equal(revised.area, active.area)
  assert.deepEqual(revised.history.slice(0, -1), active.history)
  assert.equal(revised.history.at(-1).action, 'Issue wording updated')
  assert.throws(() => reviseTicket(active, { title: 'x' }, time), /title/)
  const closed = transitionTicket(active, 'Resolved', 'Replaced sample label.', time)
  assert.throws(() => reviseTicket(closed, { title: 'New title' }, time), /Reopen/)
})

test('history search is opt-in and combines notes with queue fields', () => {
  const noted = appendTicketNote(fresh(), 'Reproduced after amber restart', time)
  assert.deepEqual(filterTickets([noted], {query:'amber'}), [])
  assert.deepEqual(filterTickets([noted], {query:'amber dispatch',searchHistory:true}), [noted])
  assert.deepEqual(filterTickets([noted], {query:'amber',searchHistory:true,status:'Resolved'}), [])
})

test('severity backlog includes waiting and excludes resolved tickets', () => {
  const waiting = transitionTicket(transitionTicket(fresh(), 'Investigating', '', time), 'Waiting for operator', 'Need lot ID', time)
  assert.deepEqual(openBySeverity([...seedTickets,waiting]), {Low:0, Medium:0, High:1, Critical:2})
})

test('current operator request survives notes and disappears after resume', () => {
  const started = transitionTicket(fresh(), 'Investigating', '', time)
  const first = transitionTicket(started, 'Waiting for operator', 'Need lot number', time)
  const noted = appendTicketNote(first, 'Called operator', time)
  assert.deepEqual(waitingRequest(noted), {note:'Need lot number',at:time})
  const resumed = transitionTicket(noted, 'Investigating', '', time)
  assert.equal(waitingRequest(resumed), null)
  assert.equal(waitingRequest(transitionTicket(resumed,'Waiting for operator','Need screenshot',time)).note,'Need screenshot')
})

test('creation range is inclusive in UTC and combines with queue filters', () => {
  assert.deepEqual(filterTickets(seedTickets,{createdFrom:'2026-12-12',createdTo:'2026-12-12'}).map(t=>t.id),['TX-104','TX-103'])
  assert.deepEqual(filterTickets(seedTickets,{createdTo:'2026-12-11',openOnly:true}),[])
  const offset = createTicket(fields,{id:'offset',at:'2026-12-13T01:00:00+05:30'})
  assert.deepEqual(filterTickets([offset],{createdTo:'2026-12-12'}),[offset])
})

test('latest resolution is visible only while the incident is resolved', () => {
  let ticket=transitionTicket(transitionTicket(fresh(),'Investigating','',time),'Resolved','Reset printer.',time)
  assert.deepEqual(latestResolution(ticket),{note:'Reset printer.',at:time})
  ticket=transitionTicket(ticket,'Investigating','Issue recurred.',time)
  assert.equal(latestResolution(ticket),null)
  ticket=transitionTicket(ticket,'Resolved','Replaced driver.',time)
  assert.equal(latestResolution(ticket).note,'Replaced driver.')
})

test('open incident age is based on creation rather than latest note', () => {
  const ticket=appendTicketNote(fresh(),'Issue is recurring.','2026-12-14T12:00:00Z')
  assert.equal(openAgeHours(ticket,Date.parse('2026-12-15T12:00:00Z')),48)
  assert.equal(openAgeHours(ticket,Date.parse(time)-1000),0)
  assert.equal(openAgeHours({...ticket,status:'Resolved'}),null)
})

test('follow-up count excludes resolved incidents and uses exact 24h boundary', () => {
 const created=Date.parse(time)
 assert.equal(followUpCount([fresh()],created+86400000-1),0)
 assert.equal(followUpCount([fresh(),{...fresh(),status:'Resolved'}],created+86400000),1)
})

test('update range uses latest event date inclusive in UTC', () => {
 const updated=appendTicketNote(fresh(),'Shift checked.','2026-12-14T23:59:59Z')
 assert.deepEqual(filterByUpdateDate([fresh(),updated],'2026-12-14','2026-12-14'),[updated])
 assert.deepEqual(filterByUpdateDate([fresh(),updated],'','2026-12-13'),[fresh()])
})

test('reopen count tracks repeat incidents, excluding ordinary investigation transitions', () => {
 let ticket=transitionTicket(fresh(),'Investigating','',time)
 assert.equal(countReopens(ticket),0)
 for(let i=0;i<2;i++) {
  ticket=transitionTicket(ticket,'Resolved','Queue reset.',time)
  ticket=transitionTicket(ticket,'Investigating','Issue returned.',time)
 }
 assert.equal(countReopens(ticket),2)
})

test('resolution duration measures creation to latest closure only', () => {
 let ticket=transitionTicket(fresh(),'Investigating','',time)
 assert.equal(resolutionDurationHours(ticket),null)
 ticket=transitionTicket(ticket,'Resolved','Queue cleared.','2026-12-13T14:30:00Z')
 assert.equal(resolutionDurationHours(ticket),2.5)
 ticket=transitionTicket(ticket,'Investigating','Issue returned.','2026-12-13T15:00:00Z')
 assert.equal(resolutionDurationHours(ticket),null)
})

test('waiting age uses operator request rather than later support notes', () => {
 let ticket=transitionTicket(fresh(),'Investigating','',time)
 ticket=transitionTicket(ticket,'Waiting for operator','Need screenshot.','2026-12-13T13:00:00Z')
 ticket=appendTicketNote(ticket,'Operator reminded.','2026-12-13T14:00:00Z')
 assert.equal(waitingAgeHours(ticket,Date.parse('2026-12-13T15:00:00Z')),2)
 ticket=transitionTicket(ticket,'Investigating','Screenshot provided.','2026-12-13T15:00:00Z')
 assert.equal(waitingAgeHours(ticket),null)
})

test('normalizes width and composed Unicode in multi-term incident searches',()=>{const ticket={...fresh(),title:'Ｃafé label printer'};assert.deepEqual(filterTickets([ticket],{query:'cafe\u0301 printer'}),[ticket]);assert.deepEqual(filterTickets([ticket],{query:'café unknown'}),[])});

import {countByStatus} from './tickets.js'
test('status workload includes each workflow state and zeros',()=>{assert.deepEqual(countByStatus([fresh(),...seedTickets]),{'New':2,'Investigating':1,'Waiting for operator':0,'Resolved':1});});

import {prioritizeOldestTickets} from './tickets.js'
test('oldest priority order first groups open high severity tickets then oldest',()=>{const a=fresh(),b={...a,id:'b',history:[{at:'2026-01-01',action:'Ticket created'}]},c={...b,id:'c',status:'Resolved'};assert.deepEqual(prioritizeOldestTickets([a,b,c]).map(x=>x.id),['b',a.id,'c']);});

import {waitingOverHours} from './tickets.js'
test('long-wait flag uses the operator request rather than subsequent support notes',()=>{const x=transitionTicket(transitionTicket(fresh(),'Investigating','',time),'Waiting for operator','Need the sample report',time);const later=appendTicketNote(x,'Still waiting for operator',new Date(Date.parse(time)+3600000).toISOString());assert.equal(waitingOverHours(later,24,Date.parse(time)+86400000),true);assert.equal(waitingOverHours(later,24,Date.parse(time)+86399999),false);assert.equal(waitingOverHours(fresh(),24,Date.parse(time)+86400000),false)});

import {firstInvestigationHours} from './tickets.js'
test('first investigation measures initial acknowledgement and ignores later reopens',()=> {
 let ticket=fresh();assert.equal(firstInvestigationHours(ticket),null);
 ticket=transitionTicket(ticket,'Investigating','','2026-12-13T13:30:00Z');
 ticket=transitionTicket(ticket,'Resolved','Issue fixed.','2026-12-13T14:00:00Z');
 ticket=transitionTicket(ticket,'Investigating','Issue repeated.','2026-12-13T15:00:00Z');
 assert.equal(firstInvestigationHours(ticket),1.5);
});

import {unresolvedUnassigned} from './tickets.js'
test('unassigned workload excludes resolved and assigned issues',()=> {
 const ticket=fresh();
 assert.deepEqual(unresolvedUnassigned([ticket,{...ticket,id:'2',team:'Service Desk'},{...ticket,id:'3',status:'Resolved'}]),[ticket]);
});

import {adjustDateRange} from './tickets.js'
test('editing either date endpoint clears only the contradictory range endpoint',()=> {
 const filters={createdFrom:'2026-12-10',createdTo:'2026-12-14',updatedFrom:'2026-12-11',updatedTo:'2026-12-12'};
 assert.deepEqual(adjustDateRange(filters,'updatedFrom','2026-12-13'),{...filters,updatedFrom:'2026-12-13',updatedTo:''});
 assert.deepEqual(adjustDateRange(filters,'createdTo','2026-12-09'),{...filters,createdFrom:'',createdTo:'2026-12-09'});
 assert.deepEqual(adjustDateRange(filters,'createdTo','2026-12-10'),{...filters,createdTo:'2026-12-10'});
});

test('queue flags clear conflicting status and expose only compatible choices', async () => {
  const {toggleQueueFlag, availableQueueStatuses} = await import('./tickets.js');
  assert.deepEqual(toggleQueueFlag({status:'Investigating'},'longWaitingOnly',true),{status:'',longWaitingOnly:true,investigationBacklogOnly:false});
  assert.equal(toggleQueueFlag({status:'Waiting for operator'},'longWaitingOnly',true).status,'Waiting for operator');
  assert.deepEqual(availableQueueStatuses({longWaitingOnly:true,openOnly:true}),['Waiting for operator']);
  assert.equal(toggleQueueFlag({status:'Resolved'},'staleOnly',true).status,'');
  assert.ok(!availableQueueStatuses({openOnly:true}).includes('Resolved'));
  assert.ok(availableQueueStatuses({}).includes('Resolved'));
});

test('first-investigation backlog counts new incidents at threshold, not active or resolved ones', async () => {
  const {waitingForInvestigation,toggleQueueFlag} = await import('./tickets.js');
  const now = Date.parse(time)+4*3600000;
  assert.equal(waitingForInvestigation(fresh(),now),true);
  assert.equal(waitingForInvestigation(fresh(),now-1),false);
  assert.equal(waitingForInvestigation(transitionTicket(fresh(),'Investigating','',time),now),false);
  assert.equal(toggleQueueFlag({status:'New',investigationBacklogOnly:true},'longWaitingOnly',true).investigationBacklogOnly,false);
});

test('local restore preserves the original by disabling saves on damaged or duplicate values', () => {
 const t=fresh()
 const other={...t,id:'TX-OTHER'}
 const store=value=>({getItem:()=>value,setItem:()=>assert.fail('Restore must not write')})
 assert.deepEqual(restoreTickets(store(JSON.stringify([t,other])),seedTickets),{tickets:[t,other],canSave:true,raw:JSON.stringify([t,other])})
 for (const damaged of [{...other,status:'Resolved'},{id:'incomplete'},{...t,title:'Duplicate ticket ID'}]) {
   assert.deepEqual(restoreTickets(store(JSON.stringify([t,damaged])),seedTickets),{tickets:[t],canSave:false})
 }
 assert.deepEqual(restoreTickets(store('[]'),seedTickets),{tickets:[],canSave:true,raw:'[]'})
 assert.deepEqual(restoreTickets(store('{'),seedTickets),{tickets:seedTickets,canSave:false})
 assert.deepEqual(restoreTickets(store(null),seedTickets),{tickets:seedTickets,canSave:true,raw:null})
})

import { persistTicketsIfUnchanged } from './tickets.js';

test('guarded persistence preserves other tabs and advances the expected saved snapshot', () => {
  let raw = null;
  const storage = { getItem: () => raw, setItem: (key, value) => { raw = value; } };
  const initial = [fresh()];
  const first = persistTicketsIfUnchanged(storage, null, initial);
  assert.equal(first.status, 'saved');
  assert.equal(first.raw, raw);
  const changed = [transitionTicket(fresh(), 'Investigating', '', time)];
  const second = persistTicketsIfUnchanged(storage, first.raw, changed);
  assert.equal(second.status, 'saved');
  assert.notEqual(second.raw, first.raw);
  assert.deepEqual(persistTicketsIfUnchanged(storage, first.raw, initial), { status: 'conflict' });
  assert.equal(raw, second.raw);
  raw = null; // Another tab reset the demo.
  assert.deepEqual(persistTicketsIfUnchanged(storage, second.raw, changed), { status: 'conflict' });
  assert.equal(raw, null);
  assert.deepEqual(persistTicketsIfUnchanged({getItem:()=>null,setItem:()=>{throw Error('quota')}}, null, initial), {status:'unavailable'});
});

test('new ticket and support events reject invalid or backward timestamps', () => {
  const ticket = fresh()
  assert.throws(() => createTicket(fields, {id:'bad',at:'invalid'}), /timestamp/)
  const backwards = '2026-12-13T11:59:59Z'
  for (const action of [
    () => transitionTicket(ticket,'Investigating','',backwards),
    () => appendTicketNote(ticket,'Operator checked.',backwards),
    () => reviseTicket(ticket,{title:'New wording',details:ticket.details},backwards),
    () => rerouteTicket(ticket,'Production','High',backwards),
    () => assignTicket(ticket,'Reporting',backwards),
  ]) assert.throws(action, /device clock/)
  assert.equal(ticket.history.length,1)
  assert.throws(() => appendTicketNote(ticket,'Operator checked.','invalid'),/timestamp/)
  const equalInstant = '2026-12-13T17:30:00+05:30'
  assert.equal(appendTicketNote(ticket,'Operator checked.',equalInstant).history.at(-1).at,equalInstant)
})

import { formatEventUtc } from './tickets.js'
test('visible event timestamps agree with UTC date filters for offset timestamps', () => {
  const ticket = createTicket(fields,{id:'offset',at:'2026-12-26T01:15:30+05:30'})
  assert.equal(formatEventUtc(ticket.history[0].at),'2026-12-25 19:45:30 UTC')
  assert.deepEqual(filterTickets([ticket],{createdFrom:'2026-12-25',createdTo:'2026-12-25'}),[ticket])
  assert.deepEqual(filterTickets([ticket],{createdFrom:'2026-12-26'}),[])
})

test('workflow replay rejects historical clock regressions even when statuses are valid', async () => {
 const {hasValidWorkflow} = await import('./tickets.js')
 const ticket=transitionTicket(fresh(),'Investigating','',time)
 const backwards={...ticket,history:[ticket.history[0],{...ticket.history[1],at:'2026-12-13T11:59:59Z'}]}
 assert.equal(hasValidWorkflow(backwards),false)
 // Equality across time zones is allowed and supported.
 const equal={...ticket,history:[ticket.history[0],{...ticket.history[1],at:'2026-12-13T17:30:00+05:30'}]}
 assert.equal(hasValidWorkflow(equal),true)
 const store={getItem:()=>JSON.stringify([fresh(),{...backwards,id:'backwards'}]),setItem:()=>assert.fail('must preserve original')}
 assert.deepEqual(restoreTickets(store,seedTickets),{tickets:[fresh()],canSave:false})
})

test('workflow restore checks assignment and routing audit chain against stored metadata', async () => {
  const {hasValidWorkflow} = await import('./tickets.js')
  let ticket = fresh()
  ticket = assignTicket(ticket,'Application Support',time)
  ticket = rerouteTicket(ticket,'Inventory','High',time)
  ticket = rerouteTicket(ticket,'Reporting','Medium',time)
  assert.equal(hasValidWorkflow(ticket),true)
  assert.equal(hasValidWorkflow({...ticket,team:'Reporting'}),false)
  assert.equal(hasValidWorkflow({...ticket,area:'Production'}),false)
  const altered = {...ticket,history:ticket.history.map((e,i)=>i===3?{...e,note:'Dispatch / Critical → Reporting / Medium'}:e)}
  assert.equal(hasValidWorkflow(altered),false)
  const unknown = {...ticket,history:ticket.history.map((e,i)=>i===1?{...e,note:'Unknown team'}:e)}
  assert.equal(hasValidWorkflow(unknown),false)
  assert.equal(hasValidWorkflow(assignTicket(ticket,'',time)),true)
})

test('new backlog and reopened queue cannot hide each other behind contradictory filters', async () => {
 const {toggleQueueFlag,availableQueueStatuses,changeQueueStatus} = await import('./tickets.js')
 const backlog=toggleQueueFlag({status:'Resolved',reopenedOnly:true,longWaitingOnly:true},'investigationBacklogOnly',true)
 assert.deepEqual(backlog,{status:'New',reopenedOnly:false,longWaitingOnly:false,investigationBacklogOnly:true})
 assert.deepEqual(availableQueueStatuses(backlog),['New'])
 const reopened=toggleQueueFlag(backlog,'reopenedOnly',true)
 assert.equal(reopened.status,'')
 assert.equal(reopened.investigationBacklogOnly,false)
 assert.equal(availableQueueStatuses(reopened).includes('New'),false)
 assert.equal(changeQueueStatus({...backlog,longWaitingOnly:true},'').longWaitingOnly,false)
 assert.equal(changeQueueStatus(backlog,'').investigationBacklogOnly,false)
})

test('multi-term history search normalizes once per field and skips excluded queues', () => {
  const ticket = appendTicketNote(fresh(), 'ＲＥＰＯＲＴ mismatch', time)
  const excluded = {...seedTickets[2],get history(){throw new Error('Resolved filter should short-circuit history')}}
  assert.deepEqual(filterTickets([ticket,excluded], {query:'report printer CRITICAL', searchHistory:true,openOnly:true}), [ticket])
  assert.deepEqual(filterTickets([ticket], {query:'report printer',searchHistory:false}), [])
  assert.deepEqual(filterTickets([ticket], {query:'ＲＥＰＯＲＴ printer',searchHistory:true,createdFrom:'2026-12-14'}), [])
  assert.deepEqual(filterTickets([ticket], {query:'   ',status:'New'}), [ticket])
});


test('ticket creation, events and restore reject impossible or ambiguous calendar timestamps', async () => {
 const {hasValidWorkflow} = await import('./tickets.js');
 for (const at of ['2026-02-29T10:00:00Z','2026-04-31T10:00:00+05:30','2026-13-01T10:00:00Z','2026-12-13T24:00:00Z','2026-12-13T10:00:00','2026-12-13','2026-12-13T10:00:00+99:00']) {
   assert.throws(()=>createTicket(fields,{id:'bad',at}),/timestamp/);
   assert.throws(()=>appendTicketNote(fresh(),'Sample note',at),/timestamp/);
   assert.equal(hasValidWorkflow({...fresh(),history:[{at,action:'Ticket created'}]}),false);
 }
 assert.equal(hasValidWorkflow(createTicket(fields,{id:'leap',at:'2028-02-29T10:00:00.123+05:30'})),true);
 assert.equal(hasValidWorkflow(createTicket(fields,{id:'century',at:'2000-02-29T10:00:00Z'})),true);
 assert.throws(()=>createTicket(fields,{id:'no-leap',at:'2100-02-29T10:00:00Z'}),/timestamp/);
});

import {hasUnsavedTicketWork,warnBeforeLeaving} from './tickets.js';
test('leave guard warns for unsaved new incident or finalized updates and clears on save/reset', () => {
 const original=[fresh()]; const changed=[appendTicketNote(fresh(),'Added sample note',time)];
 const form={title:'',details:'',area:'Production',severity:'Medium'};
 assert.equal(hasUnsavedTicketWork(original,original,form,form),false);
 for(const field of [{title:'Draft'},{details:'Details'},{area:'Dispatch'},{severity:'Critical'}]) assert.equal(hasUnsavedTicketWork(original,original,{...form,...field},form),true);
 assert.equal(hasUnsavedTicketWork(changed,original,form,form),true);
 assert.equal(hasUnsavedTicketWork(changed,changed,form,form),false);
 let listener;
 const remove=warnBeforeLeaving({addEventListener:(name,fn)=>{assert.equal(name,'beforeunload');listener=fn;},removeEventListener:(name,fn)=>{assert.equal(name,'beforeunload');assert.equal(fn,listener);listener=null;}});
 const event={preventDefault(){this.prevented=true;}};
 listener(event);assert.equal(event.prevented,true);assert.equal(event.returnValue,true);
 remove();assert.equal(listener,null);
});


import {currentOpenSince, currentOpenHours, sortCurrentOpenOldest} from './tickets.js';
test('reopened episodes use the last reopening rather than creation or last update', () => {
  const [older,,resolved] = seedTickets;
  let ticket = transitionTicket(resolved, 'Investigating', '', '2026-12-13T08:00:00Z');
  ticket = transitionTicket(ticket, 'Resolved', 'Fixed again', '2026-12-13T09:00:00Z');
  ticket = transitionTicket(ticket, 'Investigating', '', '2026-12-13T10:00:00Z');
  ticket = appendTicketNote(ticket, 'Working on it', '2026-12-13T10:30:00Z');
  assert.equal(currentOpenSince(ticket), '2026-12-13T10:00:00Z');
  assert.equal(currentOpenHours(ticket, Date.parse('2026-12-13T11:30:00Z')), 1.5);
  assert.equal(currentOpenHours(ticket, Date.parse('2026-12-13T09:30:00Z')), 0);
  assert.equal(currentOpenSince(older), older.history[0].at);
  assert.equal(currentOpenSince(resolved), null);
  assert.equal(currentOpenHours(resolved), null);
  const records = [resolved,ticket,older];
  assert.deepEqual(sortCurrentOpenOldest(records), [older,ticket,resolved]);
  assert.deepEqual(records, [resolved,ticket,older]);
});

import {totalOpenHours} from './tickets.js';
test('total open episode time sums each open period without counting resolved gaps',()=>{
  const [freshTicket,,resolved] = seedTickets;
  assert.equal(totalOpenHours(freshTicket,Date.parse('2026-12-12T11:40:00Z')),1.5);
  assert.equal(totalOpenHours(freshTicket,Date.parse('2026-12-12T10:09:00Z')),0);
  assert.equal(totalOpenHours(resolved,Date.parse('2026-12-28T00:00:00Z')),2.75);
  let ticket = transitionTicket(resolved,'Investigating','','2026-12-13T09:00:00Z');
  ticket = transitionTicket(ticket,'Resolved','Sample fixed','2026-12-13T10:30:00Z');
  assert.equal(totalOpenHours(ticket),4.25);
  ticket = transitionTicket(ticket,'Investigating','','2026-12-14T11:00:00Z');
  ticket = transitionTicket(ticket,'Waiting for operator','Need lot code','2026-12-14T11:30:00Z');
  assert.equal(totalOpenHours(ticket,Date.parse('2026-12-14T13:00:00Z')),6.25);
  assert.equal(currentOpenHours(ticket,Date.parse('2026-12-14T13:00:00Z')),2);
  assert.equal(totalOpenHours(ticket,Date.parse('2026-12-14T10:00:00Z')),4.25);
});

import {openPhaseHours} from './tickets.js';
test('phase durations reconcile across waits, notes, resolution gaps and reopenings',()=>{
 let ticket=createTicket({title:'Delayed report',details:'Synthetic test details',area:'Reporting',severity:'Medium'},{id:'TX-PHASE',at:'2026-12-20T08:00:00Z'});
 ticket=transitionTicket(ticket,'Investigating','','2026-12-20T09:00:00Z');
 ticket=transitionTicket(ticket,'Waiting for operator','Need sample data','2026-12-20T10:00:00Z');
 ticket=appendTicketNote(ticket,'Waiting still','2026-12-20T11:00:00Z');
 ticket=assignTicket(ticket,'Reporting','2026-12-20T12:00:00Z');
 ticket=transitionTicket(ticket,'Investigating','','2026-12-20T13:00:00Z');
 ticket=transitionTicket(ticket,'Resolved','Updated report','2026-12-20T14:00:00Z');
 const resolved={New:1,Investigating:2,'Waiting for operator':3};
 assert.deepEqual(openPhaseHours(ticket,Date.parse('2026-12-21T08:00:00Z')),resolved);
 ticket=transitionTicket(ticket,'Investigating','','2026-12-21T09:00:00Z');
 const now=Date.parse('2026-12-21T10:30:00Z');
 const phases=openPhaseHours(ticket,now);
 assert.deepEqual(phases,{New:1,Investigating:3.5,'Waiting for operator':3});
 assert.equal(Object.values(phases).reduce((a,b)=>a+b,0),totalOpenHours(ticket,now));
 assert.deepEqual(openPhaseHours(ticket,Date.parse('2026-12-21T08:00:00Z')),resolved);
});
test('phase durations include current new and current waiting intervals',()=>{
 const fresh=seedTickets[0];
 assert.deepEqual(openPhaseHours(fresh,Date.parse(fresh.history[0].at)+1800000),{New:0.5,Investigating:0,'Waiting for operator':0});
 const waiting=transitionTicket(seedTickets[1],'Waiting for operator','Need data','2026-12-12T10:00:00Z');
 const now=Date.parse('2026-12-12T12:00:00Z');
 const phases=openPhaseHours(waiting,now);
 assert.equal(phases['Waiting for operator'],2);
 assert.ok(Math.abs(Object.values(phases).reduce((a,b)=>a+b,0)-totalOpenHours(waiting,now)) < 1e-10);
});

import {updateNoteDraft,emptyNoteDraft} from './tickets.js';
test('incident note drafts keep separate fields and tickets, survive filtering and clear independently',()=>{
 const empty=new Map();
 const first=updateNoteDraft(empty,'TX-104','progress','Investigate now');
 const both=updateNoteDraft(first,'TX-104','support','Check shift');
 const second=updateNoteDraft(both,'__proto__','support','Safe keyed note');
 const chosen=updateNoteDraft(second,'TX-104','choice','Waiting for operator');
 assert.equal(chosen.get('TX-104').choice,'Waiting for operator');
 assert.equal(chosen.get('TX-104').progress,'Investigate now');
 const resetChoice=updateNoteDraft(chosen,'TX-104','choice','');
 assert.deepEqual(resetChoice.get('TX-104'),second.get('TX-104'));
 assert.deepEqual(first.get('TX-104'),{...emptyNoteDraft,progress:'Investigate now'});
 assert.deepEqual(second.get('TX-104'),{...emptyNoteDraft,progress:'Investigate now',support:'Check shift',choice:''});
 assert.equal(second.get('__proto__').support,'Safe keyed note');
 assert.equal(empty.size,0);
 assert.equal(updateNoteDraft(second,'TX-104','progress','Investigate now'),second);
 const filtered=filterTickets(seedTickets,{status:'Resolved'});
 assert.ok(!filtered.some(ticket=>ticket.id==='TX-104'));
 assert.equal(second.get('TX-104').progress,'Investigate now');
 const clearedProgress=updateNoteDraft(second,'TX-104','progress','');
 assert.equal(clearedProgress.get('TX-104').support,'Check shift');
 const clearedFirst=updateNoteDraft(clearedProgress,'TX-104','support','');
 assert.equal(clearedFirst.has('TX-104'),false);
 assert.equal(clearedFirst.size,1);
 const blank={title:'',details:'',area:'Production',severity:'Medium'};
 assert.equal(hasUnsavedTicketWork(seedTickets,seedTickets,blank,blank,clearedFirst),true);
 const clearedAll=updateNoteDraft(clearedFirst,'__proto__','support','');
 assert.equal(hasUnsavedTicketWork(seedTickets,seedTickets,blank,blank,clearedAll),false);
 assert.throws(()=>updateNoteDraft(empty,'TX-104','unknown','x'));
});

test('wording and routing drafts survive filtered tickets and preserve intentional blank edits', () => {
  const ticket = seedTickets[0];
  const id = ticket.id;
  let drafts = updateNoteDraft(new Map(), id, 'issueTitle', '');
  assert.equal(drafts.get(id).issueTitle, '');
  assert.equal(drafts.get(id).issueDetails, null);
  drafts = updateNoteDraft(drafts,id,'issueDetails','New synthetic details');
  drafts = updateNoteDraft(drafts,id,'routeArea','Dispatch');
  drafts = updateNoteDraft(drafts,id,'routeSeverity','High');
  drafts = updateNoteDraft(drafts,id,'support','Check the system');
  assert.deepEqual(filterTickets([ticket],{status:'Resolved'}),[]);
  assert.equal(drafts.get(id).issueDetails,'New synthetic details');
  const blank = {title:'',details:'',area:'Production',severity:'Medium'};
  assert.equal(hasUnsavedTicketWork(seedTickets,seedTickets,blank,blank,drafts),true);
  const before = drafts;
  for (const key of ['issueTitle','issueDetails','routeArea','routeSeverity']) drafts = updateNoteDraft(drafts,id,key,null);
  assert.equal(before.get(id).issueTitle,'');
  assert.equal(drafts.get(id).support,'Check the system');
  assert.equal(updateNoteDraft(drafts,id,'support','').size,0);
  assert.throws(()=>updateNoteDraft(drafts,id,'progress',null));
  assert.throws(()=>updateNoteDraft(drafts,id,'issueTitle',false));
});

test('oldest current waiting request sorts pending operators by the latest request, not creation or support notes', async () => {
  const {sortCurrentWaitingOldest} = await import('./tickets.js')
  const mk = id => createTicket(fields,{id,at:time})
  const investigate = ticket => transitionTicket(ticket,'Investigating','',time)
  const wait = (ticket,at) => transitionTicket(ticket,'Waiting for operator','Confirm lot number',at)
  const early = appendTicketNote(wait(investigate(mk('early')),'2026-12-13T12:30:00Z'),'Reminder sent','2026-12-13T16:00:00Z')
  const earlierButResumed = transitionTicket(wait(investigate(mk('resumed')),'2026-12-13T12:10:00Z'),'Investigating','','2026-12-13T13:00:00Z')
  const again = wait(earlierButResumed,'2026-12-13T15:00:00Z')
  const middle = wait(investigate(mk('middle')),'2026-12-13T14:00:00Z')
  const newTicket = mk('new')
  const source = [again,newTicket,middle,earlierButResumed,early]
  assert.deepEqual(sortCurrentWaitingOldest(source),[early,middle,again,newTicket,earlierButResumed])
  assert.deepEqual(source,[again,newTicket,middle,earlierButResumed,early])
  assert.deepEqual(sortCurrentWaitingOldest([]),[])
})


test('support team workload reconciles open, critical, waiting and exact follow-up queue filters', async () => {
  const {teamWorkload} = await import('./tickets.js');
  const waiting = transitionTicket(transitionTicket(fresh(),'Investigating','','2026-12-13T13:00:00Z'),'Waiting for operator','Need sample','2026-12-13T14:00:00Z');
  const assigned = assignTicket(waiting,'Application Support','2026-12-13T15:00:00Z');
  const tickets = [assigned,seedTickets[1],seedTickets[2]];
  const now = Date.parse('2026-12-14T15:00:00Z');
  const rows = teamWorkload(tickets, now);
  assert.deepEqual(rows.find(row=>row.team==='Application Support'),{team:'Application Support',open:1,critical:1,waiting:1,followUp:1});
  assert.equal(teamWorkload(tickets, now-1).find(row=>row.team==='Application Support').followUp,0);
  assert.equal(rows.reduce((sum,row)=>sum+row.open,0),summarize(tickets).open);
  for (const row of rows) {
    const {team}=row;
    assert.equal(row.open,filterTickets(tickets,{team,openOnly:true,now}).length);
    assert.equal(row.critical,filterTickets(tickets,{team,openOnly:true,severity:'Critical',now}).length);
    assert.equal(row.waiting,filterTickets(tickets,{team,status:'Waiting for operator',now}).length);
    assert.equal(row.followUp,filterTickets(tickets,{team,staleOnly:true,now}).length);
  }
  assert.deepEqual(teamWorkload([],now).map(row=>row.open),[0,0,0,0]);
});


test('cumulative open queue order excludes resolved gaps and keeps resolved tickets last', async () => {
  const {sortTotalOpenLongest,totalOpenHours} = await import('./tickets.js')
  const start='2026-12-13T00:00:00Z'
  const at=h=>new Date(Date.parse(start)+h*3600000).toISOString()
  const create=(id,h,severity='Medium')=>createTicket({...fields,severity},{id,at:at(h)})
  let recurring=create('Recurring',0)
  recurring=transitionTicket(recurring,'Investigating','',at(0))
  recurring=transitionTicket(recurring,'Resolved','Initial repair complete',at(5))
  recurring=transitionTicket(recurring,'Investigating','Issue returned',at(9))
  recurring=appendTicketNote(recurring,'Investigating today',at(10))
  const continuous=create('Continuous',5)
  let closed=create('Closed',0)
  closed=transitionTicket(closed,'Investigating','',at(0))
  closed=transitionTicket(closed,'Resolved','Issue repaired',at(10))
  const newer=create('Newer',11)
  const now=Date.parse(at(12))
  assert.equal(totalOpenHours(recurring,now),8)
  assert.equal(totalOpenHours(continuous,now),7)
  assert.equal(totalOpenHours(closed,now),10)
  const source=[newer,closed,continuous,recurring]
  assert.deepEqual(sortTotalOpenLongest(source,now),[recurring,continuous,newer,closed])
  assert.deepEqual(source,[newer,closed,continuous,recurring])
  assert.deepEqual(sortTotalOpenLongest([],now),[])
})

test('cumulative open queue ties use severity and stable ticket IDs', async () => {
  const {sortTotalOpenLongest} = await import('./tickets.js')
  const make=(id,severity)=>createTicket({...fields,severity},{id,at:time})
  const low=make('A-low','Low'), alpha=make('A-critical','Critical'), beta=make('B-critical','Critical')
  const now=Date.parse(time)+3600000
  assert.deepEqual(sortTotalOpenLongest([beta,low,alpha],now),[alpha,beta,low])
})
