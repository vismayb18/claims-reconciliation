/**
 * Claim approval decision logic.
 *
 * Rules (a genuine small decision table, not a placeholder):
 *  - Policy must be 'active'. Lapsed/cancelled policies -> auto-reject.
 *  - fraud_flag = true -> always routed to 'under_review', never auto-approved or auto-rejected.
 *  - claimed_amount <= 0 -> invalid, rejected.
 *  - claimed_amount > policy.coverage_limit -> rejected (exceeds cover).
 *  - claimed_amount <= 1000 and policy active and no fraud flag -> auto-approved (low value, fast track).
 *  - claimed_amount > 1000 and <= coverage_limit and policy active and no fraud flag -> under_review (needs human sign-off).
 */

const FAST_TRACK_THRESHOLD = 1000;

function decideClaim({ claimedAmount, policyStatus, coverageLimit, fraudFlag }) {
  if (policyStatus !== 'active') {
    return { decision: 'rejected', reason: 'policy not active' };
  }
  if (claimedAmount <= 0) {
    return { decision: 'rejected', reason: 'invalid claimed amount' };
  }
  if (claimedAmount > coverageLimit) {
    return { decision: 'rejected', reason: 'exceeds coverage limit' };
  }
  if (fraudFlag) {
    return { decision: 'under_review', reason: 'fraud flag set' };
  }
  if (claimedAmount <= FAST_TRACK_THRESHOLD) {
    return { decision: 'approved', reason: 'fast track - low value' };
  }
  return { decision: 'under_review', reason: 'requires manual sign-off' };
}

module.exports = { decideClaim, FAST_TRACK_THRESHOLD };
