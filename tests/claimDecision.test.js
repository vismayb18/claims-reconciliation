const { decideClaim, FAST_TRACK_THRESHOLD } = require('../server/claimDecision');

describe('Claim decision logic - Decision Table coverage', () => {
  // Each row is a genuine decision table entry: policyStatus x fraudFlag x amount-vs-thresholds
  const table = [
    { name: 'lapsed policy always rejected regardless of amount/fraud',
      input: { claimedAmount: 500, policyStatus: 'lapsed', coverageLimit: 5000, fraudFlag: false },
      expected: 'rejected' },
    { name: 'cancelled policy always rejected',
      input: { claimedAmount: 500, policyStatus: 'cancelled', coverageLimit: 5000, fraudFlag: false },
      expected: 'rejected' },
    { name: 'active, low value, no fraud -> fast track approved',
      input: { claimedAmount: 500, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false },
      expected: 'approved' },
    { name: 'active, high value, no fraud, within cover -> under review',
      input: { claimedAmount: 3000, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false },
      expected: 'under_review' },
    { name: 'active, low value, fraud flagged -> under review (fraud overrides fast track)',
      input: { claimedAmount: 500, policyStatus: 'active', coverageLimit: 5000, fraudFlag: true },
      expected: 'under_review' },
    { name: 'active, amount exceeds coverage limit -> rejected',
      input: { claimedAmount: 6000, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false },
      expected: 'rejected' },
    { name: 'active, zero amount -> rejected (invalid)',
      input: { claimedAmount: 0, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false },
      expected: 'rejected' },
    { name: 'active, negative amount -> rejected (invalid)',
      input: { claimedAmount: -50, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false },
      expected: 'rejected' },
  ];

  test.each(table)('$name', ({ input, expected }) => {
    expect(decideClaim(input).decision).toBe(expected);
  });
});

describe('Claim decision logic - Boundary Value Analysis on fast-track threshold', () => {
  const base = { policyStatus: 'active', coverageLimit: 5000, fraudFlag: false };

  test(`exactly at threshold (${FAST_TRACK_THRESHOLD}) is still fast-tracked (inclusive boundary)`, () => {
    expect(decideClaim({ ...base, claimedAmount: FAST_TRACK_THRESHOLD }).decision).toBe('approved');
  });

  test(`one unit below threshold (${FAST_TRACK_THRESHOLD - 1}) is fast-tracked`, () => {
    expect(decideClaim({ ...base, claimedAmount: FAST_TRACK_THRESHOLD - 1 }).decision).toBe('approved');
  });

  test(`one unit above threshold (${FAST_TRACK_THRESHOLD + 1}) requires review`, () => {
    expect(decideClaim({ ...base, claimedAmount: FAST_TRACK_THRESHOLD + 1 }).decision).toBe('under_review');
  });

  test('boundary at coverage limit itself is accepted, not rejected', () => {
    expect(decideClaim({ ...base, claimedAmount: 5000 }).decision).not.toBe('rejected');
  });

  test('one unit over coverage limit is rejected', () => {
    expect(decideClaim({ ...base, claimedAmount: 5001 }).decision).toBe('rejected');
  });

  test('smallest valid positive amount (0.01) is accepted as valid', () => {
    expect(decideClaim({ ...base, claimedAmount: 0.01 }).decision).not.toBe('rejected');
  });

  test('zero is the invalid boundary, rejected', () => {
    expect(decideClaim({ ...base, claimedAmount: 0 }).decision).toBe('rejected');
  });
});

describe('Claim decision logic - Equivalence Partitioning on policyStatus', () => {
  // Partition 1: active (valid class) - represented by one member, 'active'
  test('partition: active policy is processed normally (not auto-rejected)', () => {
    const result = decideClaim({ claimedAmount: 500, policyStatus: 'active', coverageLimit: 5000, fraudFlag: false });
    expect(result.decision).not.toBe('rejected');
  });

  // Partition 2: inactive statuses (invalid class) - represented by two members to confirm
  // both are treated identically by the partition, not by coincidence
  test.each(['lapsed', 'cancelled'])('partition: inactive status "%s" is always rejected', (status) => {
    const result = decideClaim({ claimedAmount: 500, policyStatus: status, coverageLimit: 5000, fraudFlag: false });
    expect(result.decision).toBe('rejected');
    expect(result.reason).toBe('policy not active');
  });
});
