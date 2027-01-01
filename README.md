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

The UI uses React state and native form controls; `src/tickets.js` owns the status rules, filtering, validation, KPIs, and safe storage reads. `src/tickets.test.js` covers those rules with Node's built-in test runner. Draft inputs and filters are not saved. Status choices and support/progress note drafts remain attached to the ticket in the current session when filters hide its card, and can be discarded explicitly. Navigating away prompts a browser warning while a new-issue form, status/support note drafts or finalized records remain unsaved; this is not automatic draft recovery.

## Triage and handover drill

1. Log a fictional Dispatch issue, change its area or severity, and assign Application Support.
2. Start investigating, add a support note without changing the status, and request information from the operator.
3. In the queue, open the plant-area breakdown. Select an area, sort by priority, and check that a waiting ticket remains open. Try clearing the filters and switching the history to newest first. Sort by oldest current open episode to separate reopened incidents from those open since creation; resolved issues appear last. Select the Waiting on operator counter or sort by oldest current operator request to prioritize unanswered requests; past waiting episodes are ignored and support notes do not reset the current request start. A reopened issue shows both its age since creation and age since the most recent reopening. Sort by longest cumulative open time to prioritize recurring open incidents with the greatest combined open duration; resolved incidents appear last. Its total open episode time sums all periods in an open status, excluding time between resolution and reopening; this is elapsed open time, not staff working hours. The phase breakdown separates New, Investigating and Waiting for operator across all episodes; support notes and assignment updates do not restart these timers.
4. Open the support-team breakdown to compare open, critical, waiting and 24-hour follow-up counts, select a count to enter its matching queue, or download aggregate team counts across all incidents without incident wording or IDs. Download the filtered CSV for a shift handover. The open-workload CSV lists age since initial creation, the current open episode age, cumulative open episode hours, time since the latest update, support team and the 24-hour follow-up flag without issue wording. The resolution metrics CSV also includes cumulative open episode hours for currently resolved incidents. Download the visible phase duration CSV to compare these intervals across open and resolved incidents without exporting issue wording. Download the JSON separately if you need a full backup: CSV deliberately omits ticket details and notes.
5. Preview the JSON in a separate browser profile. Confirm that import adds missing IDs only and does not overwrite tickets with the same ID. Cancel if the preview differs from what you expected.
6. Resume the investigation, resolve it with a note, and reload. Confirm the status, assignment and history remain available.

All ticket records stay in the current browser unless someone downloads and shares a file. Before saving, the app checks that storage still matches the previously read value. If another tab changed it, later local updates remain unsaved rather than overwriting that tab’s records. Export your local session before reloading if needed. This is best-effort conflict detection, not atomic multi-user locking.
Use only synthetic data. The 24-hour follow-up flag is a demo rule, not a service-level guarantee.

## Practice challenge

Try pausing an investigation with **Waiting for operator**. Record what information is needed, then resume the investigation before resolving it. As an extension, add an optional reason category and test that older tickets still load.

New ticket updates and backup validation reject impossible calendar timestamps and require an explicit UTC offset or Z; updates reject invalid timestamps and backward device-clock readings instead of corrupting update order. Correct the device clock and retry if the app reports this condition; existing imported records remain unchanged. Restore and backup validation also check the latest recorded routing and assignment against ticket metadata and reject contradictory routing chains.
