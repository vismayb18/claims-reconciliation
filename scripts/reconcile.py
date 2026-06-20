#!/usr/bin/env python3
"""
Independent reconciliation comparison utility.

Connects directly to the SQLite database used by the Express API and
re-derives, from first principles in a separate language/codebase, whether
every paid claim's payment total matches its claimed amount, and whether
every approved claim has actually been paid. This exists to cross-check the
batch reconciliation logic implemented in server/app.js using an
independent implementation - the same principle as having two separate
systems verify each other in a real reconciliation pipeline.

Usage: python3 scripts/reconcile.py [path-to-db]
"""
import sqlite3
import sys
import os


def connect(db_path):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def fetch_claims(conn):
    return conn.execute("SELECT * FROM claims").fetchall()


def fetch_completed_payments_for_claim(conn, claim_id):
    return conn.execute(
        "SELECT * FROM payments WHERE claim_id = ? AND status = 'completed'",
        (claim_id,),
    ).fetchall()


def reconcile(db_path):
    conn = connect(db_path)
    claims = fetch_claims(conn)

    mismatches = []
    unpaid_approved = []
    orphaned_payments = []

    claim_ids = {c["id"] for c in claims}

    for claim in claims:
        payments = fetch_completed_payments_for_claim(conn, claim["id"])
        total_paid = sum(p["amount"] for p in payments)

        if claim["status"] == "paid":
            if abs(total_paid - claim["claimed_amount"]) > 0.001:
                mismatches.append({
                    "claim_number": claim["claim_number"],
                    "claimed_amount": claim["claimed_amount"],
                    "total_paid": total_paid,
                    "difference": round(total_paid - claim["claimed_amount"], 2),
                })

        if claim["status"] == "approved" and len(payments) == 0:
            unpaid_approved.append(claim["claim_number"])

    all_payments = conn.execute("SELECT * FROM payments").fetchall()
    for payment in all_payments:
        if payment["claim_id"] not in claim_ids:
            orphaned_payments.append(payment["id"])

    conn.close()

    return {
        "total_claims_checked": len(claims),
        "amount_mismatches": mismatches,
        "unpaid_approved_claims": unpaid_approved,
        "orphaned_payments": orphaned_payments,
    }


def print_report(report):
    print(f"\nReconciliation report — {report['total_claims_checked']} claims checked\n")

    if report["amount_mismatches"]:
        print(f"AMOUNT MISMATCHES ({len(report['amount_mismatches'])}):")
        for m in report["amount_mismatches"]:
            print(f"  - {m['claim_number']}: claimed {m['claimed_amount']}, "
                  f"paid {m['total_paid']} (diff {m['difference']})")
    else:
        print("AMOUNT MISMATCHES: none found")

    if report["unpaid_approved_claims"]:
        print(f"\nUNPAID APPROVED CLAIMS ({len(report['unpaid_approved_claims'])}):")
        for c in report["unpaid_approved_claims"]:
            print(f"  - {c}")
    else:
        print("\nUNPAID APPROVED CLAIMS: none found")

    if report["orphaned_payments"]:
        print(f"\nORPHANED PAYMENTS ({len(report['orphaned_payments'])}): {report['orphaned_payments']}")
    else:
        print("\nORPHANED PAYMENTS: none found")

    print()


if __name__ == "__main__":
    db_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(__file__), "..", "data.sqlite"
    )
    if not os.path.exists(db_path):
        print(f"Database not found at {db_path}")
        sys.exit(1)

    report = reconcile(db_path)
    print_report(report)

    has_issues = bool(report["amount_mismatches"] or report["orphaned_payments"])
    sys.exit(1 if has_issues else 0)
