const { pool, withTransaction } = require('../config/db');
const { round2 } = require('../services/emiCalculator');
const { postEmiCollectionVoucher } = require('../services/accountingService');

function buildWhatsappPayload({ receiptNo, customerName, loanNo, amountPaid, paymentMode, outstandingBalance }) {
  const message =
    `Micro360 Receipt ${receiptNo}\n` +
    `Customer: ${customerName}\n` +
    `Loan A/C: ${loanNo}\n` +
    `Paid: INR ${Number(amountPaid).toFixed(2)} (${paymentMode})\n` +
    `Balance Principal: INR ${Number(outstandingBalance).toFixed(2)}\n` +
    `Thank you for your timely repayment.`;
  return {
    text: message,
    shareUrl: `https://wa.me/?text=${encodeURIComponent(message)}`
  };
}

/**
 * Fetch Group Collection Sheet by Center/Group showing next unpaid EMI per member.
 */
async function getGroupCollectionSheet(req, res) {
  try {
    const { groupId } = req.params;
    const [rows] = await pool.query(
      `SELECT l.id AS loan_id, l.loan_no, l.emi_amount, l.outstanding_principal,
              c.id AS customer_id, c.customer_code, c.full_name, c.mobile,
              ls.id AS schedule_id, ls.installment_no, ls.due_date,
              (ls.total_due - ls.paid_amount) AS due_balance
       FROM loans l
       JOIN customers c ON c.id = l.customer_id
       JOIN loan_schedules ls ON ls.loan_id = l.id
       WHERE l.group_id = ? AND l.status IN ('ACTIVE', 'OVERDUE')
         AND ls.status IN ('PENDING', 'PARTIAL', 'OVERDUE')
         AND ls.installment_no = (
           SELECT MIN(s2.installment_no)
           FROM loan_schedules s2
           WHERE s2.loan_id = l.id AND s2.status IN ('PENDING', 'PARTIAL', 'OVERDUE')
         )
       ORDER BY c.full_name`,
      [groupId]
    );
    res.json({ sheet: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * Collect single or batch EMI receipts (supports Group Sheet, Individual, Pre-closure, and Offline Sync).
 */
async function collectEmiPayment(req, res) {
  try {
    const {
      loanId,
      amountPaid,
      paymentMode = 'CASH',
      transactionRef = null,
      isPreclosure = false,
      clientOfflineId = null,
      collectedAt = new Date().toISOString().slice(0, 19).replace('T', ' ')
    } = req.body;

    if (!loanId || Number(amountPaid) <= 0) {
      return res.status(400).json({ error: 'Valid loanId and positive amountPaid are required' });
    }

    const result = await withTransaction(async (conn) => {
      // Idempotency guard for Flutter offline sync
      if (clientOfflineId) {
        const [existing] = await conn.query(
          'SELECT * FROM billing_receipts WHERE client_offline_id = ? LIMIT 1',
          [clientOfflineId]
        );
        if (existing.length) {
          return { duplicate: true, receipt: existing[0] };
        }
      }

      const [loanRows] = await conn.query(
        `SELECT l.*, c.full_name, c.mobile
         FROM loans l JOIN customers c ON c.id = l.customer_id
         WHERE l.id = ? FOR UPDATE`,
        [loanId]
      );
      if (!loanRows.length) throw new Error('Loan not found');
      const loan = loanRows[0];

      let remaining = Number(amountPaid);
      let principalPaidTotal = 0;
      let interestPaidTotal = 0;
      let primaryScheduleId = null;

      if (isPreclosure) {
        principalPaidTotal = round2(loan.outstanding_principal);
        interestPaidTotal = round2(Math.max(0, remaining - principalPaidTotal));
        await conn.query(
          `UPDATE loan_schedules
           SET paid_amount = total_due, paid_principal = principal_due, paid_interest = interest_due,
               status = 'PAID', paid_at = NOW()
           WHERE loan_id = ? AND status != 'PAID'`,
          [loanId]
        );
      } else {
        const [schedules] = await conn.query(
          `SELECT * FROM loan_schedules
           WHERE loan_id = ? AND status IN ('PENDING', 'PARTIAL', 'OVERDUE')
           ORDER BY installment_no ASC FOR UPDATE`,
          [loanId]
        );

        for (const inst of schedules) {
          if (remaining <= 0) break;
          if (!primaryScheduleId) primaryScheduleId = inst.id;

          const instBalance = round2(inst.total_due - inst.paid_amount);
          const applyAmt = round2(Math.min(remaining, instBalance));
          const intRemaining = round2(inst.interest_due - inst.paid_interest);
          const intPart = round2(Math.min(applyAmt, Math.max(0, intRemaining)));
          const prinPart = round2(applyAmt - intPart);

          const newPaid = round2(inst.paid_amount + applyAmt);
          const newStatus = newPaid >= inst.total_due - 0.01 ? 'PAID' : 'PARTIAL';

          await conn.query(
            `UPDATE loan_schedules
             SET paid_amount = ?, paid_principal = paid_principal + ?, paid_interest = paid_interest + ?,
                 status = ?, paid_at = IF(? = 'PAID', NOW(), paid_at)
             WHERE id = ?`,
            [newPaid, prinPart, intPart, newStatus, newStatus, inst.id]
          );

          principalPaidTotal = round2(principalPaidTotal + prinPart);
          interestPaidTotal = round2(interestPaidTotal + intPart);
          remaining = round2(remaining - applyAmt);
        }
      }

      const newOutstandingPrincipal = round2(Math.max(0, loan.outstanding_principal - principalPaidTotal));
      const newOutstandingInterest = round2(Math.max(0, loan.outstanding_interest - interestPaidTotal));
      const newLoanStatus = newOutstandingPrincipal <= 0.01 ? 'CLOSED' : 'ACTIVE';

      await conn.query(
        `UPDATE loans
         SET outstanding_principal = ?, outstanding_interest = ?, status = ?
         WHERE id = ?`,
        [newOutstandingPrincipal, newOutstandingInterest, newLoanStatus, loanId]
      );

      const receiptNo = `RCP-${req.user.receipt_prefix}-${Date.now().toString().slice(-7)}`;
      const waPayload = buildWhatsappPayload({
        receiptNo,
        customerName: loan.full_name,
        loanNo: loan.loan_no,
        amountPaid,
        paymentMode,
        outstandingBalance: newOutstandingPrincipal
      });

      const [recRes] = await conn.query(
        `INSERT INTO billing_receipts
          (receipt_no, client_offline_id, branch_id, loan_id, schedule_id, customer_id,
           collected_by, payment_mode, transaction_ref, amount_paid, principal_component,
           interest_component, is_preclosure, whatsapp_payload, collected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          receiptNo, clientOfflineId, loan.branch_id, loanId, primaryScheduleId,
          loan.customer_id, req.user.id, paymentMode, transactionRef,
          Number(amountPaid), principalPaidTotal, interestPaidTotal,
          isPreclosure ? 1 : 0, waPayload.text, collectedAt
        ]
      );

      await postEmiCollectionVoucher(conn, {
        branchId: loan.branch_id,
        entryDate: collectedAt.slice(0, 10),
        receiptId: recRes.insertId,
        receiptNo,
        paymentMode,
        amountPaid: Number(amountPaid),
        principalComponent: principalPaidTotal,
        interestComponent: interestPaidTotal,
        createdBy: req.user.id,
        narration: `EMI Receipt ${receiptNo} for ${loan.loan_no} (${loan.full_name})`
      });

      return {
        duplicate: false,
        receipt: {
          id: recRes.insertId,
          receiptNo,
          loanNo: loan.loan_no,
          customerName: loan.full_name,
          amountPaid: Number(amountPaid),
          principalComponent: principalPaidTotal,
          interestComponent: interestPaidTotal,
          paymentMode,
          outstandingPrincipal: newOutstandingPrincipal,
          loanStatus: newLoanStatus,
          whatsapp: waPayload
        }
      };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

module.exports = { getGroupCollectionSheet, collectEmiPayment };
