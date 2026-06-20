/**
 * SQL validation utility for the claims reconciliation platform.
 * Runs directly against the live SQLite database to verify referential
 * integrity and business-rule consistency.
 *
 * Usage: node sql/validate.js [path-to-db]
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const dbPath = process.argv[2] || path.join(__dirname, '..', 'data.sqlite');
const db = new DatabaseSync(dbPath);

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`PASS  ${label}`);
  } else {
    console.log(`FAIL  ${label}${detail ? ' - ' + detail : ''}`);
    failures++;
  }
}

console.log(`\nValidating database: ${dbPath}\n`);

// 1. Every claim references an existing policy
const orphanedClaims = db.prepare(`
  SELECT c.id FROM claims c WHERE NOT EXISTS (SELECT 1 FROM policies p WHERE p.id = c.policy_id)
`).all();
check('No claims reference a non-existent policy', orphanedClaims.length === 0,
  `orphaned claim ids: ${orphanedClaims.map(c => c.id).join(', ')}`);

// 2. Every payment references an existing claim
const orphanedPayments = db.prepare(`
  SELECT p.id FROM payments p WHERE NOT EXISTS (SELECT 1 FROM claims c WHERE c.id = p.claim_id)
`).all();
check('No payments reference a non-existent claim', orphanedPayments.length === 0);

// 3. No claim exceeds its policy's coverage limit
const overLimitClaims = db.prepare(`
  SELECT c.claim_number, c.claimed_amount, p.coverage_limit
  FROM claims c JOIN policies p ON c.policy_id = p.id
  WHERE c.claimed_amount > p.coverage_limit AND c.status != 'rejected'
`).all();
check('No non-rejected claim exceeds its policy coverage limit', overLimitClaims.length === 0,
  JSON.stringify(overLimitClaims));

// 4. Every paid claim has at least one completed payment
const paidWithoutPayment = db.prepare(`
  SELECT c.claim_number FROM claims c
  WHERE c.status = 'paid' AND NOT EXISTS (
    SELECT 1 FROM payments pay WHERE pay.claim_id = c.id AND pay.status = 'completed'
  )
`).all();
check('Every claim marked paid has a completed payment', paidWithoutPayment.length === 0,
  paidWithoutPayment.map(c => c.claim_number).join(', '));

// 5. No claim against a lapsed/cancelled policy is in 'approved' or 'paid' status
const invalidApprovals = db.prepare(`
  SELECT c.claim_number, p.status AS policy_status, c.status AS claim_status
  FROM claims c JOIN policies p ON c.policy_id = p.id
  WHERE p.status != 'active' AND c.status IN ('approved', 'paid')
`).all();
check('No claim against an inactive policy is approved or paid', invalidApprovals.length === 0,
  JSON.stringify(invalidApprovals));

// 6. Payment totals per claim never exceed the claimed amount by more than rounding tolerance
const overpaidClaims = db.prepare(`
  SELECT c.claim_number, c.claimed_amount, SUM(pay.amount) AS total_paid
  FROM claims c JOIN payments pay ON pay.claim_id = c.id
  WHERE pay.status = 'completed'
  GROUP BY c.id
  HAVING total_paid > c.claimed_amount + 0.01
`).all();
check('No claim has been overpaid relative to its claimed amount', overpaidClaims.length === 0,
  JSON.stringify(overpaidClaims));

// 7. batch_runs exceptions_found never exceeds claims_processed
const impossibleBatches = db.prepare(`
  SELECT id FROM batch_runs WHERE exceptions_found > claims_processed
`).all();
check('No batch run reports more exceptions than claims processed', impossibleBatches.length === 0);

console.log(`\n${failures === 0 ? 'All checks passed.' : failures + ' check(s) failed.'}\n`);
process.exit(failures === 0 ? 0 : 1);
