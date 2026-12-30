import test from 'node:test'
import assert from 'node:assert/strict'
import { queueCsv, historyCsv, makeBackup, parseBackup, missingTickets } from './exports.js'
import { seedTickets } from './tickets.js'
test('backup carries the version and all ticket records', () => {
 assert.deepEqual(JSON.parse(makeBackup(seedTickets)),{format:'textile-erp-tickets',version:1,tickets:seedTickets})
})
test('restore validator rejects unsupported, corrupt and duplicate backups', () => {
 assert.deepEqual(parseBackup(makeBackup(seedTickets)),seedTickets)
 assert.throws(()=>parseBackup('{'),/valid JSON/)
 assert.throws(()=>parseBackup('{"version":2}'),/supported/)
 assert.throws(()=>parseBackup(makeBackup([seedTickets[0],seedTickets[0]])),/duplicate/)
 assert.throws(()=>parseBackup(makeBackup([{id:'bad'}])),/invalid/)
 assert.throws(()=>parseBackup('x'.repeat(1_000_001)),/too large/)
})
test('backup merge leaves existing IDs unchanged', () => {
 const [current,other]=seedTickets
 assert.deepEqual(missingTickets([current],[{...current,title:'Do not replace'},other,other]),[other])
})
test('CSV escapes commas and quotes and neutralizes formula-like cells', () => {
 const csv=queueCsv([{...seedTickets[0],title:'=SUM(1, "2")'}])
 assert.match(csv,/"'=SUM\(1, ""2""\)"/)
 assert.match(csv,/^"Ticket","Title"/)
})

test('backup size limit measures UTF-8 bytes rather than character count', () => {
  assert.throws(() => parseBackup('₹'.repeat(400_000)), /too large/)
})

test('history CSV exports all events with formula-safe notes', () => {
 const ticket={...seedTickets[0],history:[...seedTickets[0].history,{at:'2026-12-13T12:00:00Z',action:'Support note added',note:'=SUM(1,2)'}]}
 const csv=historyCsv([ticket])
 assert.equal(csv.split('\r\n').length,4)
 assert.match(csv, /"'=SUM\(1,2\)"/)
 assert.match(csv, /"Ticket","Timestamp","Action","Note"/)
})

test('CSV guards fullwidth spreadsheet formula prefixes', () => {
  for (const title of ['＝SUM(1,2)','＋42','＠cmd','－42']) assert.ok(queueCsv([{...seedTickets[0],title}]).includes('"\''+title+'"'))
})

test('backup rejects invalid issue identifiers or text limits', () => {
  for (const fields of [{id:' '},{title:'x'},{details:' '.repeat(20)},{details:'x'.repeat(501)}]) {
    assert.throws(() => parseBackup(makeBackup([{...seedTickets[0],...fields}])), /invalid/)
  }
})

test('queue export explicitly labels both old and empty support assignments', () => {
  for (const team of [undefined,'']) assert.ok(queueCsv([{...seedTickets[0],team}]).includes('"Unassigned"'))
  assert.ok(queueCsv([{...seedTickets[0],team:'Reporting'}]).includes('"Reporting"'))
})

import {resolutionCsv} from './exports.js'
test('resolution metrics only export currently resolved cases and elapsed hours',()=>{const csv=resolutionCsv(seedTickets);assert.ok(csv.includes('"TX-102","Reporting","Medium","2026-12-11T14:15:00Z","2.75","0"'));assert.ok(!csv.includes('TX-103'));assert.equal(resolutionCsv([]).split('\r\n').length,2);});

test('first investigation CSV includes pending tickets and exact elapsed hours without issue text', async () => {
  const {investigationCsv}=await import('./exports.js');
  const ticket={id:'TX-X',area:'Dispatch',severity:'High',title:'private title',details:'private details',history:[{at:'2026-12-12T08:00:00Z',action:'Ticket created'}]};
  const started={...ticket,id:'TX-Y',history:[...ticket.history,{at:'2026-12-12T09:30:00Z',action:'New → Investigating',note:'private note'}]};
  const csv=investigationCsv([ticket,started]);
  assert.match(csv, /"TX-X","Dispatch","High","2026-12-12T08:00:00Z","",""/);
  assert.match(csv, /"TX-Y","Dispatch","High","2026-12-12T08:00:00Z","2026-12-12T09:30:00Z","1.50"/);
  assert.doesNotMatch(csv,/private/);
});

test('backup import replays the workflow and checks required notes', () => {
 const cases = [
   {...seedTickets[0], status:'Resolved'},
   {...seedTickets[0], history:[{...seedTickets[0].history[0],action:'Support note added'}]},
   {...seedTickets[0], status:'Resolved', history:[...seedTickets[0].history,{at:'2026-12-13T12:00:00Z',action:'New → Resolved',note:'Invalid skip'}]},
   {...seedTickets[1], status:'Waiting for operator',history:[...seedTickets[1].history,{at:'2026-12-13T12:00:00Z',action:'Investigating → Waiting for operator',note:'  '}]},
   {...seedTickets[2], history:seedTickets[2].history.map((e,i)=>i===2?{...e,note:'abc'}:e)},
   {...seedTickets[2], history:[...seedTickets[2].history,{at:'2026-12-13T12:00:00Z',action:'Ticket created'}]}
 ];
 for (const ticket of cases) assert.throws(()=>parseBackup(makeBackup([ticket])),/invalid workflow history/)
 const waiting={...seedTickets[1],status:'Waiting for operator',history:[...seedTickets[1].history,{at:'2026-12-13T12:00:00Z',action:'Investigating → Waiting for operator',note:'Need lot ID'}]}
 const updated={...waiting,history:[...waiting.history,{at:'2026-12-13T13:00:00Z',action:'Assignment changed',note:'Application Support'}],team:'Application Support'}
 assert.deepEqual(parseBackup(makeBackup([updated])),[updated])
})

test('backup preview distinguishes unchanged tickets from conflicting IDs without merging', async () => {
 const {previewTicketImport}=await import('./exports.js')
 const [first,second,third]=seedTickets
 const identical={...first,team:'',history:[{action:'Ticket created',at:'2026-12-12T15:40:00+05:30'}]}
 const conflicting={...second,details:'Replacement text should not overwrite the current ticket.'}
 const result=previewTicketImport([first,second],[identical,conflicting,third])
 assert.deepEqual(result,{additions:[third],identical:[first.id],conflicts:[second.id]})
 assert.deepEqual(missingTickets([first,second],[identical,conflicting,third]),[third])
})

import {waitingCsv} from './exports.js';
import {transitionTicket, assignTicket} from './tickets.js';
test('waiting report includes only current waiting incidents and excludes private notes', () => {
  const waiting=transitionTicket(seedTickets[1],'Waiting for operator','Need private lot ID','2026-12-12T10:00:00Z');
  const assigned=assignTicket(waiting,'Application Support','2026-12-12T10:10:00Z');
  const resumed=transitionTicket({...waiting,id:'TX-A'},'Investigating','','2026-12-12T10:20:00Z');
  const again=transitionTicket({...resumed,id:'TX-B'},'Waiting for operator','Need another private note','2026-12-12T11:00:00Z');
  const csv=waitingCsv([assigned,resumed,again,...seedTickets],Date.parse('2026-12-12T11:30:00Z'));
  assert.match(csv,/"TX-103","Inventory","High","Application Support","2026-12-12T10:00:00Z","1.50"/);
  assert.match(csv,/"TX-B","Inventory","High","Unassigned","2026-12-12T11:00:00Z","0.50"/);
  assert.doesNotMatch(csv,/private|TX-A|TX-102|TX-104/);
  assert.equal(waitingCsv([]).trimEnd().split('\r\n').length,1);
});

import {openWorkloadCsv} from './exports.js';
test('open workload handover reports exact age and update age separately without issue text', () => {
 const [first,active,resolved]=seedTickets;
 const now=Date.parse('2026-12-13T10:10:00Z');
 const csv=openWorkloadCsv([first,active,resolved],now);
 assert.match(csv,/"TX-104","Dispatch","Critical","New","Unassigned","24.00","24.00","Yes"/);
 assert.match(csv,/"TX-103","Inventory","High","Investigating","Unassigned","25.75","24.50","Yes"/);
 assert.doesNotMatch(csv,/TX-102|printer|Yarn|Comparing/);
 const before=openWorkloadCsv([first],Date.parse(first.history[0].at)-1);
 assert.match(before,/"0.00","0.00","No"/);
 assert.match(openWorkloadCsv([first],now-1),/"24.00","24.00","No"/);
 assert.equal(openWorkloadCsv([resolved],now).trimEnd().split('\r\n').length,1);
});


test('open workload distinguishes a reopened incident episode from its original age', () => {
 const ticket=transitionTicket(seedTickets[2],'Investigating','Repeat fault','2026-12-13T09:00:00Z');
 const csv=openWorkloadCsv([ticket],Date.parse('2026-12-13T10:30:00Z'));
 assert.match(csv,/"Hours since creation","Hours since update","Follow-up needed","Current open episode hours"/);
 assert.match(csv,/"TX-102","Reporting","Medium","Investigating","Unassigned","47.00","1.50","No","1.50"/);
 assert.doesNotMatch(csv,/Repeat fault/);
});

test('workload and resolution CSV distinguish summed open episodes from elapsed creation age',async()=>{
  const {resolutionCsv,openWorkloadCsv}=await import('./exports.js');
  const reopened=transitionTicket(seedTickets[2],'Investigating','Sample fault again','2026-12-13T09:00:00Z');
  const open=openWorkloadCsv([reopened],Date.parse('2026-12-13T10:30:00Z'));
  assert.match(open,/"Current open episode hours","Total open episode hours"/);
  assert.match(open,/"47.00","1.50","No","1.50","4.25"/);
  const resolved=transitionTicket(reopened,'Resolved','Sample fixed','2026-12-13T10:30:00Z');
  const csv=resolutionCsv([resolved]);
  assert.match(csv,/"Elapsed hours from creation","Reopens","Total open episode hours"/);
  assert.match(csv,/"47.00","1","4.25"/);
  assert.doesNotMatch(csv,/Sample fixed/);
});

import {openPhaseCsv} from './exports.js';
test('phase export reports resolved and open rows with separate elapsed phases and no wording',()=>{
 const now=Date.parse('2026-12-12T11:10:00Z');
 const csv=openPhaseCsv([seedTickets[0],seedTickets[2]],now);
 assert.match(csv,/"TX-104","Dispatch","Critical","New","Unassigned","1.00","0.00","0.00","1.00"/);
 assert.match(csv,/"TX-102","Reporting","Medium","Resolved","Unassigned","0.50","2.25","0.00","2.75"/);
 assert.doesNotMatch(csv,/label not printing|saved filter|workstation/);
 assert.equal(openPhaseCsv([],now).trimEnd().split('\r\n').length,1);
});


test('all-team workload export includes zero rows and omits all incident wording and IDs', async () => {
  const {teamWorkloadCsv}=await import('./exports.js');
  const csv = teamWorkloadCsv(seedTickets,Date.parse('2026-12-13T10:10:00Z'));
  assert.match(csv,/"Unassigned","2","1","0","2"/);
  assert.match(csv,/"Service Desk","0","0","0","0"/);
  assert.doesNotMatch(csv,/TX-|Yarn|printer|Comparing/);
  assert.equal(csv.trimEnd().split('\r\n').length,5);
  assert.match(teamWorkloadCsv([]),/"Unassigned","0","0","0","0"/);
});
