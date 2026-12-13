# Textile ERP Support Desk

A small React/Vite portfolio demo for the first line of software support at a fictional textile plant. An operator logs an incident, then the support desk filters the queue, investigates, adds a resolution note, and reopens the issue if it returns.

**AI-assisted demo with synthetic data.** Not connected to SAP, any ERP, an actual manufacturer, or a production system. No backend, sign-in, or shared ticket data. Use fictional data only.

## Run locally

Requires Node.js 22.12+ (or a newer supported LTS).

```sh
npm ci
npm run dev
npm test
npm run build
```

## What to try

1. Log an issue in Dispatch and set severity to Critical. The Open and Critical Open counters update.
2. Start investigating. Resolve the ticket with a note, then expand its history to see both status changes.
3. Filter the queue by Resolved and search by title or ID. Reload to verify that this browser retains your tickets. To reset the demo, clear this site's local storage.

The UI uses React state and native form controls; `src/tickets.js` owns the status rules, filtering, validation, KPIs, and safe storage reads. `src/tickets.test.js` covers those rules with Node's built-in test runner. Draft inputs and filters are not saved.

## Practice challenge

Add a “Waiting for operator” status. Decide which transitions should be allowed, write a test that blocks resolving directly from that status, then expose it in the status filter and check that it still counts as open.
