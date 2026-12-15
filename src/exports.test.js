import test from 'node:test'
import assert from 'node:assert/strict'
import { queueCsv } from './exports.js'
import { seedTickets } from './tickets.js'
test('CSV escapes commas and quotes and neutralizes formula-like cells', () => {
 const csv=queueCsv([{...seedTickets[0],title:'=SUM(1, "2")'}])
 assert.match(csv,/"'=SUM\(1, ""2""\)"/)
 assert.match(csv,/^"Ticket","Title"/)
})
