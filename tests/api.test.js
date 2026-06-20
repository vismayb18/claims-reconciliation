const request = require('supertest');
const { createApp } = require('../server/app');
const fs = require('fs');
const path = require('path');

const TEST_DB = path.join(__dirname, 'test-claims.sqlite');

describe('Claims Reconciliation API', () => {
  let app;

  beforeAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    ({ app } = createApp(TEST_DB));
  });

  afterAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  let policyId, lowValueClaimId, highValueClaimId;

  test('creates a policy', async () => {
    const res = await request(app).post('/api/policies').send({
      policy_number: 'POL-001', policyholder_name: 'Jordan Reeves', coverage_limit: 5000,
    });
    expect(res.status).toBe(201);
    policyId = res.body.id;
  });

  test('rejects duplicate policy_number', async () => {
    const res = await request(app).post('/api/policies').send({
      policy_number: 'POL-001', policyholder_name: 'Duplicate', coverage_limit: 1000,
    });
    expect(res.status).toBe(409);
  });

  test('submitting a low-value claim auto-approves via decision engine', async () => {
    const res = await request(app).post('/api/claims').send({
      claim_number: 'CLM-001', policy_id: policyId, claimed_amount: 400, fraud_flag: false,
    });
    expect(res.status).toBe(201);
    expect(res.body.claim.status).toBe('approved');
    lowValueClaimId = res.body.claim.id;
  });

  test('submitting a high-value claim routes to under_review', async () => {
    const res = await request(app).post('/api/claims').send({
      claim_number: 'CLM-002', policy_id: policyId, claimed_amount: 3000, fraud_flag: false,
    });
    expect(res.status).toBe(201);
    expect(res.body.claim.status).toBe('under_review');
    highValueClaimId = res.body.claim.id;
  });

  test('submitting a claim against a non-existent policy fails', async () => {
    const res = await request(app).post('/api/claims').send({
      claim_number: 'CLM-999', policy_id: 999999, claimed_amount: 100,
    });
    expect(res.status).toBe(404);
  });

  test('cannot pay an under_review claim', async () => {
    const res = await request(app).post('/api/payments').send({
      claim_id: highValueClaimId, amount: 3000,
    });
    expect(res.status).toBe(409);
  });

  test('paying an approved claim marks it paid', async () => {
    const res = await request(app).post('/api/payments').send({
      claim_id: lowValueClaimId, amount: 400,
    });
    expect(res.status).toBe(201);

    const claim = await request(app).get(`/api/claims/${lowValueClaimId}`);
    expect(claim.body.status).toBe('paid');
  });

  test('manually approving the under_review claim then paying the wrong amount creates a detectable mismatch', async () => {
    await request(app).patch(`/api/claims/${highValueClaimId}/status`).send({ status: 'approved' });
    await request(app).post('/api/payments').send({ claim_id: highValueClaimId, amount: 2500 }); // underpaid on purpose

    const batchRes = await request(app).post('/api/batch/run');
    expect(batchRes.status).toBe(201);
    expect(batchRes.body.exceptions_found).toBeGreaterThanOrEqual(1);

    const exceptions = await request(app).get('/api/exceptions');
    expect(exceptions.body.some(e => e.type === 'amount_mismatch' && e.claim_id === highValueClaimId)).toBe(true);
  });

  test('resolving an exception marks it resolved', async () => {
    const exceptions = await request(app).get('/api/exceptions?resolved=false');
    const target = exceptions.body[0];
    const res = await request(app).patch(`/api/exceptions/${target.id}/resolve`);
    expect(res.status).toBe(200);
    expect(res.body.resolved).toBe(1);
  });

  test('summary stats reflect claim counts by status', async () => {
    const res = await request(app).get('/api/stats/summary');
    expect(res.status).toBe(200);
    expect(res.body.totalClaims).toBeGreaterThanOrEqual(2);
  });
});
