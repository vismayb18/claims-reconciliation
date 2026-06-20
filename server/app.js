const express = require('express');
const cors = require('cors');
const path = require('path');
const { initDb } = require('./db');
const { decideClaim } = require('./claimDecision');

function createApp(dbPath) {
  const db = initDb(dbPath || path.join(__dirname, '..', 'data.sqlite'));
  const app = express();
  app.use(cors());
  app.use(express.json());

  const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

  // ---------- Policies ----------

  app.get('/api/policies', (req, res) => {
    res.json(db.prepare('SELECT * FROM policies ORDER BY id').all());
  });

  app.post('/api/policies', (req, res) => {
    const { policy_number, policyholder_name, coverage_limit, status } = req.body;
    if (!policy_number || !policyholder_name || coverage_limit == null) {
      return res.status(400).json({ error: 'policy_number, policyholder_name and coverage_limit are required' });
    }
    try {
      const result = db.prepare(
        'INSERT INTO policies (policy_number, policyholder_name, status, coverage_limit) VALUES (?, ?, ?, ?)'
      ).run(policy_number, policyholder_name, status || 'active', coverage_limit);
      res.status(201).json(db.prepare('SELECT * FROM policies WHERE id = ?').get(result.lastInsertRowid));
    } catch (e) {
      res.status(409).json({ error: 'policy_number must be unique' });
    }
  });

  app.get('/api/policies/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM policies WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Policy not found' });
    res.json(row);
  });

  // ---------- Claims ----------

  app.get('/api/claims', (req, res) => {
    const { status } = req.query;
    if (status) {
      return res.json(db.prepare('SELECT * FROM claims WHERE status = ? ORDER BY id').all(status));
    }
    res.json(db.prepare('SELECT * FROM claims ORDER BY id').all());
  });

  app.get('/api/claims/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Claim not found' });
    res.json(row);
  });

  // Submits a claim and runs it through the real decision engine immediately
  app.post('/api/claims', (req, res) => {
    const { claim_number, policy_id, claimed_amount, fraud_flag } = req.body;
    if (!claim_number || !policy_id || claimed_amount == null) {
      return res.status(400).json({ error: 'claim_number, policy_id and claimed_amount are required' });
    }
    const policy = db.prepare('SELECT * FROM policies WHERE id = ?').get(policy_id);
    if (!policy) return res.status(404).json({ error: 'Policy not found' });

    const decision = decideClaim({
      claimedAmount: claimed_amount,
      policyStatus: policy.status,
      coverageLimit: policy.coverage_limit,
      fraudFlag: !!fraud_flag,
    });

    const status = decision.decision === 'approved' ? 'approved'
      : decision.decision === 'rejected' ? 'rejected'
      : 'under_review';

    const ts = now();
    let result;
    try {
      result = db.prepare(
        'INSERT INTO claims (claim_number, policy_id, claimed_amount, fraud_flag, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(claim_number, policy_id, claimed_amount, fraud_flag ? 1 : 0, status, ts, ts);
    } catch (e) {
      return res.status(409).json({ error: 'claim_number must be unique' });
    }

    const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ claim, decisionReason: decision.reason });
  });

  app.patch('/api/claims/:id/status', (req, res) => {
    const { status } = req.body;
    const VALID = ['submitted', 'under_review', 'approved', 'rejected', 'paid'];
    if (!VALID.includes(status)) return res.status(400).json({ error: 'invalid status' });
    const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id);
    if (!claim) return res.status(404).json({ error: 'Claim not found' });
    db.prepare('UPDATE claims SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), req.params.id);
    res.json(db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id));
  });

  // ---------- Payments ----------

  app.get('/api/payments', (req, res) => {
    res.json(db.prepare('SELECT * FROM payments ORDER BY id').all());
  });

  app.post('/api/payments', (req, res) => {
    const { claim_id, amount } = req.body;
    if (!claim_id || amount == null) return res.status(400).json({ error: 'claim_id and amount are required' });
    const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(claim_id);
    if (!claim) return res.status(404).json({ error: 'Claim not found' });
    if (claim.status !== 'approved') {
      return res.status(409).json({ error: 'cannot pay a claim that is not approved' });
    }
    const result = db.prepare('INSERT INTO payments (claim_id, amount, payment_date, status) VALUES (?, ?, ?, ?)')
      .run(claim_id, amount, now(), 'completed');
    db.prepare("UPDATE claims SET status = 'paid', updated_at = ? WHERE id = ?").run(now(), claim_id);
    res.status(201).json(db.prepare('SELECT * FROM payments WHERE id = ?').get(result.lastInsertRowid));
  });

  app.get('/api/claims/:id/payments', (req, res) => {
    res.json(db.prepare('SELECT * FROM payments WHERE claim_id = ? ORDER BY id').all(req.params.id));
  });

  // ---------- Exceptions ----------

  app.get('/api/exceptions', (req, res) => {
    const { resolved } = req.query;
    if (resolved !== undefined) {
      return res.json(db.prepare('SELECT * FROM exceptions WHERE resolved = ? ORDER BY id').all(resolved === 'true' ? 1 : 0));
    }
    res.json(db.prepare('SELECT * FROM exceptions ORDER BY id').all());
  });

  app.patch('/api/exceptions/:id/resolve', (req, res) => {
    const existing = db.prepare('SELECT * FROM exceptions WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Exception not found' });
    db.prepare('UPDATE exceptions SET resolved = 1 WHERE id = ?').run(req.params.id);
    res.json(db.prepare('SELECT * FROM exceptions WHERE id = ?').get(req.params.id));
  });

  // ---------- Batch / reconciliation ----------

  // Runs a reconciliation pass: every approved claim with no completed payment after N days
  // becomes an exception. Every paid claim whose payment amount doesn't match claimed_amount
  // becomes an exception. This is the same logic the Python script runs independently for
  // cross-validation (see scripts/reconcile.py).
  app.post('/api/batch/run', (req, res) => {
    const claims = db.prepare('SELECT * FROM claims').all();
    let exceptionsFound = 0;
    const ts = now();

    for (const claim of claims) {
      const payments = db.prepare("SELECT * FROM payments WHERE claim_id = ? AND status = 'completed'").all(claim.id);
      const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);

      if (claim.status === 'paid' && totalPaid !== claim.claimed_amount) {
        db.prepare('INSERT INTO exceptions (claim_id, type, description, created_at) VALUES (?, ?, ?, ?)')
          .run(claim.id, 'amount_mismatch',
            `Claim ${claim.claim_number}: claimed ${claim.claimed_amount}, paid ${totalPaid}`, ts);
        exceptionsFound++;
      }
      if (claim.status === 'approved' && payments.length === 0) {
        db.prepare('INSERT INTO exceptions (claim_id, type, description, created_at) VALUES (?, ?, ?, ?)')
          .run(claim.id, 'unpaid_approved_claim',
            `Claim ${claim.claim_number} approved but has no completed payment`, ts);
        exceptionsFound++;
      }
    }

    const result = db.prepare(
      'INSERT INTO batch_runs (run_date, claims_processed, exceptions_found, status) VALUES (?, ?, ?, ?)'
    ).run(ts, claims.length, exceptionsFound, 'completed');

    res.status(201).json(db.prepare('SELECT * FROM batch_runs WHERE id = ?').get(result.lastInsertRowid));
  });

  app.get('/api/batch/runs', (req, res) => {
    res.json(db.prepare('SELECT * FROM batch_runs ORDER BY id DESC').all());
  });

  // ---------- Stats ----------

  app.get('/api/stats/summary', (req, res) => {
    const totalClaims = db.prepare('SELECT COUNT(*) AS c FROM claims').get().c;
    const byStatus = db.prepare('SELECT status, COUNT(*) AS c FROM claims GROUP BY status').all();
    const totalExceptions = db.prepare('SELECT COUNT(*) AS c FROM exceptions WHERE resolved = 0').get().c;
    res.json({ totalClaims, byStatus, openExceptions: totalExceptions });
  });

  return { app, db };
}

module.exports = { createApp };
