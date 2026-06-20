# Claims Reconciliation Platform — QA Automation Project

A small but fully working insurance claims processing and reconciliation
system, built to practise risk-based test design techniques (decision tables,
boundary value analysis, equivalence partitioning) against a real rules
engine, and cross-system data validation across two independent codebases.

## What this actually is

- A real Express + SQLite backend (16 endpoints) modelling policies, claims,
  payments, exceptions, and batch reconciliation runs.
- A standalone, testable claim approval decision engine
  (`server/claimDecision.js`) implementing genuine business rules: policy
  status checks, coverage limit checks, fraud-flag routing, and a fast-track
  value threshold.
- **18 Jest tests** applying real decision-table, boundary-value, and
  equivalence-partitioning technique against that decision engine — all passing.
- **10 Jest + Supertest tests** against the live API, including an end-to-end
  scenario that deliberately underpays a claim and confirms the system
  detects it — all passing.
- **A genuinely independent Python reconciliation script**
  (`scripts/reconcile.py`) that connects directly to the same SQLite database
  and re-derives claim/payment mismatches from scratch, in a different
  language, as a real cross-validation check rather than re-running the same
  logic twice. Verified to catch the same deliberately-injected £200
  underpayment as the API's own batch process.
- **7 SQL validation checks** (`sql/validate.js`) run directly against the
  database file, covering referential integrity and business-rule consistency
  — all passing.

## Honest scope note

This project does not call itself "enterprise-grade" or claim integration
with legacy batch systems, REST APIs, and scheduled interfaces simultaneously
— that would overstate what a single-person practice project can credibly
demonstrate. What it does demonstrate, for real: a rules engine tested with
named QA techniques, two independently-implemented reconciliation paths that
agree with each other, and database-level integrity validation. No numbers
in this README or in any CV bullet derived from it are simulated or
estimated; every count is a literal test/check count that has been run.

## Running it

```bash
npm install
node server/index.js          # starts the API on http://localhost:4001
```

### Run the test suites

```bash
# Decision logic tests (decision table / boundary value / equivalence partitioning)
npx jest tests/claimDecision.test.js

# API tests (Jest + Supertest)
npx jest tests/api.test.js

# Both together
npx jest

# SQL integrity validation (run after some API activity)
node sql/validate.js data.sqlite

# Independent Python reconciliation cross-check
python3 scripts/reconcile.py data.sqlite
```

## Project structure

```
server/
  db.js               SQLite schema (policies, claims, payments, exceptions, batch_runs)
  claimDecision.js     Standalone, testable claim approval decision engine
  app.js               Express API (16 endpoints)
  index.js             Server entry point
tests/
  claimDecision.test.js  18 decision-table/boundary-value/equivalence-partitioning tests
  api.test.js            10 live API tests via Supertest
scripts/
  reconcile.py          Independent Python cross-validation reconciliation script
sql/
  validate.js            7 database integrity checks
```

## Stack

Node.js, Express, SQLite (via Node's built-in `node:sqlite`), Jest, Supertest,
Python 3 (`sqlite3` standard library module).
