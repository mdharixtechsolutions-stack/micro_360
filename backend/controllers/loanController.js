const { pool, withTransaction } = require('../config/db');
const { calculateLoanSchedule, round2 } = require('../services/emiCalculator');
const { postLoanDisbursementVoucher } = require('../services/accountingService');

/**
 * Load active members of a JLG/SHG group for Group Loan Entry.
 */
async function getGroupMembersForEntry(req, res) {
  try {
    const { groupId } = req.params;
    const [members] = await pool.query(
      `SELECT gm.id AS group_member_id, gm.member_role, c.id AS customer_id,
              c.customer_code, c.full_name, c.mobile, c.kyc_status,
              c.guarantor_name, c.guarantor_mobile
       FROM group_members gm
       JOIN customers c ON c.id = gm.customer_id
       WHERE gm.group_id = ? AND gm.is_active = 1 AND c.is_active = 1
       ORDER BY FIELD(gm.member_role, 'LEADER', 'SUB_LEADER', 'MEMBER'), c.full_name`,
      [groupId]
    );
    res.json({ members });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * Create & Disburse Group Loan (JLG/SHG) batch with member-wise loans,
 * EMI schedules, group disbursement voucher, and auto-posted journal entry.
 */
async function createGroupLoan(req, res) {
  try {
    const {
      centerId,
      groupId,
      schemeId,
      interestType,
      interestRatePa,
      tenure,
      repaymentFrequency,
      processingFeePct,
      insurancePct,
      disbursementDate,
      autoApprove = true,
      members // [{ customerId, principalAmount }]
    } = req.body;

    if (!centerId || !groupId || !Array.isArray(members) || members.length === 0) {
      return res.status(400).json({ error: 'Center, Group, and at least one member are required' });
    }

    const result = await withTransaction(async (conn) => {
      const branchId = req.user.branch_id;
      const voucherNo = `GDV-${req.user.branch_code}-${Date.now().toString().slice(-6)}`;

      let totalSanctioned = 0;
      let totalFees = 0;
      let totalProcessing = 0;
      let totalInsurance = 0;
      let totalNet = 0;

      const computedMembers = members.map((m) => {
        const calc = calculateLoanSchedule({
          principal: m.principalAmount,
          interestRatePa,
          interestType,
          tenure,
          frequency: repaymentFrequency,
          disbursementDate,
          processingFeePct,
          insurancePct
        });
        totalSanctioned = round2(totalSanctioned + calc.principal);
        totalProcessing = round2(totalProcessing + calc.processingFee);
        totalInsurance = round2(totalInsurance + calc.insuranceFee);
        totalFees = round2(totalFees + calc.processingFee + calc.insuranceFee);
        totalNet = round2(totalNet + calc.netDisbursement);
        return { customerId: m.customerId, calc };
      });

      const [batchRes] = await conn.query(
        `INSERT INTO group_disbursements
          (voucher_no, branch_id, center_id, group_id, scheme_id, member_count,
           total_sanctioned, total_fees_deducted, total_net_disbursed, disbursed_by, disbursement_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          voucherNo, branchId, centerId, groupId, schemeId,
          computedMembers.length, totalSanctioned, totalFees, totalNet,
          req.user.id, disbursementDate
        ]
      );

      const batchId = batchRes.insertId;
      const loanStatus = autoApprove ? 'ACTIVE' : 'PENDING_APPROVAL';
      const createdLoans = [];

      for (let idx = 0; idx < computedMembers.length; idx++) {
        const { customerId, calc } = computedMembers[idx];
        const loanNo = `GRP-${req.user.receipt_prefix}-${Date.now().toString().slice(-5)}-${idx + 1}`;

        const [loanRes] = await conn.query(
          `INSERT INTO loans
            (loan_no, branch_id, center_id, group_id, disbursement_batch_id, customer_id,
             scheme_id, loan_category, principal_amount, interest_type, interest_rate_pa,
             tenure, repayment_frequency, processing_fee, insurance_fee, net_disbursement,
             total_interest, total_payable, emi_amount, outstanding_principal,
             outstanding_interest, status, created_by, approved_by, disbursement_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'GROUP', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            loanNo, branchId, centerId, groupId, batchId, customerId, schemeId,
            calc.principal, interestType, interestRatePa, tenure, repaymentFrequency,
            calc.processingFee, calc.insuranceFee, calc.netDisbursement,
            calc.totalInterest, calc.totalPayable, calc.emiAmount,
            calc.principal, calc.totalInterest, loanStatus,
            req.user.id, autoApprove ? req.user.id : null, disbursementDate
          ]
        );

        const loanId = loanRes.insertId;
        for (const inst of calc.schedule) {
          await conn.query(
            `INSERT INTO loan_schedules
              (loan_id, installment_no, due_date, principal_due, interest_due, total_due)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [loanId, inst.installment_no, inst.due_date, inst.principal_due, inst.interest_due, inst.total_due]
          );
        }
        createdLoans.push({ loanId, loanNo, customerId, emiAmount: calc.emiAmount, netDisbursement: calc.netDisbursement });
      }

      if (autoApprove) {
        await postLoanDisbursementVoucher(conn, {
          branchId,
          entryDate: disbursementDate,
          sourceId: batchId,
          voucherNo: `JE-${voucherNo}`,
          principalTotal: totalSanctioned,
          processingFeeTotal: totalProcessing,
          insuranceTotal: totalInsurance,
          netDisbursedTotal: totalNet,
          createdBy: req.user.id,
          narration: `Group Loan Disbursement Voucher ${voucherNo} (${computedMembers.length} members)`
        });
      }

      return { batchId, voucherNo, totalSanctioned, totalFees, totalNet, loans: createdLoans };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * Create Individual Loan with KYC verification check, EMI schedule, and Loan Card data.
 */
async function createIndividualLoan(req, res) {
  try {
    const {
      customerId,
      schemeId,
      principalAmount,
      interestType,
      interestRatePa,
      tenure,
      repaymentFrequency,
      processingFeePct,
      insurancePct,
      disbursementDate,
      autoApprove = false
    } = req.body;

    const [custRows] = await pool.query('SELECT * FROM customers WHERE id = ?', [customerId]);
    if (!custRows.length) return res.status(404).json({ error: 'Customer not found' });
    if (custRows[0].kyc_status !== 'VERIFIED') {
      return res.status(400).json({ error: 'Customer KYC must be VERIFIED before loan creation' });
    }

    const calc = calculateLoanSchedule({
      principal: principalAmount,
      interestRatePa,
      interestType,
      tenure,
      frequency: repaymentFrequency,
      disbursementDate,
      processingFeePct,
      insurancePct
    });

    const result = await withTransaction(async (conn) => {
      const branchId = req.user.branch_id;
      const loanNo = `IND-${req.user.receipt_prefix}-${Date.now().toString().slice(-6)}`;
      const status = autoApprove ? 'ACTIVE' : 'PENDING_APPROVAL';

      const [loanRes] = await conn.query(
        `INSERT INTO loans
          (loan_no, branch_id, center_id, customer_id, scheme_id, loan_category,
           principal_amount, interest_type, interest_rate_pa, tenure, repayment_frequency,
           processing_fee, insurance_fee, net_disbursement, total_interest, total_payable,
           emi_amount, outstanding_principal, outstanding_interest, status,
           created_by, approved_by, disbursement_date)
         VALUES (?, ?, ?, ?, ?, 'INDIVIDUAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          loanNo, branchId, custRows[0].center_id, customerId, schemeId,
          calc.principal, interestType, interestRatePa, tenure, repaymentFrequency,
          calc.processingFee, calc.insuranceFee, calc.netDisbursement,
          calc.totalInterest, calc.totalPayable, calc.emiAmount,
          calc.principal, calc.totalInterest, status,
          req.user.id, autoApprove ? req.user.id : null, disbursementDate
        ]
      );

      const loanId = loanRes.insertId;
      for (const inst of calc.schedule) {
        await conn.query(
          `INSERT INTO loan_schedules
            (loan_id, installment_no, due_date, principal_due, interest_due, total_due)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [loanId, inst.installment_no, inst.due_date, inst.principal_due, inst.interest_due, inst.total_due]
        );
      }

      if (autoApprove) {
        await postLoanDisbursementVoucher(conn, {
          branchId,
          entryDate: disbursementDate,
          sourceId: loanId,
          voucherNo: `JE-${loanNo}`,
          principalTotal: calc.principal,
          processingFeeTotal: calc.processingFee,
          insuranceTotal: calc.insuranceFee,
          netDisbursedTotal: calc.netDisbursement,
          createdBy: req.user.id,
          narration: `Individual Loan Disbursement ${loanNo} (${custRows[0].full_name})`
        });
      }

      return { loanId, loanNo, status, summary: calc };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * Admin / Branch Manager loan approval or rejection.
 */
async function decideLoanApproval(req, res) {
  try {
    const { loanId } = req.params;
    const { decision } = req.body; // 'APPROVE' or 'REJECT'

    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        `SELECT l.*, c.full_name FROM loans l JOIN customers c ON c.id = l.customer_id WHERE l.id = ? FOR UPDATE`,
        [loanId]
      );
      if (!rows.length) throw new Error('Loan not found');
      const loan = rows[0];
      if (loan.status !== 'PENDING_APPROVAL') throw new Error('Loan is not pending approval');

      if (decision === 'APPROVE') {
        await conn.query(
          `UPDATE loans SET status = 'ACTIVE', approved_by = ? WHERE id = ?`,
          [req.user.id, loanId]
        );
        await postLoanDisbursementVoucher(conn, {
          branchId: loan.branch_id,
          entryDate: loan.disbursement_date,
          sourceId: loan.id,
          voucherNo: `JE-${loan.loan_no}`,
          principalTotal: loan.principal_amount,
          processingFeeTotal: loan.processing_fee,
          insuranceTotal: loan.insurance_fee,
          netDisbursedTotal: loan.net_disbursement,
          createdBy: req.user.id,
          narration: `Approved Loan Disbursement ${loan.loan_no} (${loan.full_name})`
        });
        return { loanId, status: 'ACTIVE' };
      } else {
        await conn.query(`UPDATE loans SET status = 'REJECTED', approved_by = ? WHERE id = ?`, [req.user.id, loanId]);
        return { loanId, status: 'REJECTED' };
      }
    });

    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

module.exports = {
  getGroupMembersForEntry,
  createGroupLoan,
  createIndividualLoan,
  decideLoanApproval
};
