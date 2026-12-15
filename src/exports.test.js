import test from 'node:test'
import assert from 'node:assert/strict'
import { queueCsv, makeBackup } from './exports.js'
import { seedTickets } from './tickets.js'
test('backup carries the version and all ticket records', () => {
 assert.deepEqual(JSON.parse(makeBackup(seedTickets)),{format:'textile-erp-tickets',version:1,tickets:seedTickets})
})
test('CSV escapes commas and quotes and neutralizes formula-like cells', () => {
 const csv=queueCsv([{...seedTickets[0],title:'=SUM(1, "2")'}])
 assert.match(csv,/"'=SUM\(1, ""2""\)"/)
 assert.match(csv,/^"Ticket","Title"/)
})
