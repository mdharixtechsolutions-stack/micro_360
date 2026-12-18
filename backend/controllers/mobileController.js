const { pool, withTransaction } = require('../config/db');
const { collectEmiPayment } = require('./billingController');

/**
 * AGENT: Fetch today's assigned centers, due EMIs, and summary.
 */
async function getAgentTodayRoute(req, res) {
  try {
    const agentId = req.user.id;
    const [centers] = await pool.query(
      `SELECT c.id, c.center_code, c.center_name, c.village_area, c.meeting_day, c.meeting_time
       FROM agent_center_mappings acm
       JOIN areas_centers c ON c.id = acm.center_id
       WHERE acm.agent_user_id = ? AND acm.is_active = 1`,
      [agentId]
    );

    const centerIds = centers.map((c) => c.id);
    let dueLoans = [];
    if (centerIds.length > 0) {
      const [rows] = await pool.query(
        `SELECT l.id AS loan_id, l.loan_no, l.loan_category, l.center_id, l.group_id,
                g.group_name, c.full_name AS customer_name, c.mobile,
                ls.id AS schedule_id, ls.installment_no, ls.due_date,
                (ls.total_due - ls.paid_amount) AS amount_due, l.outstanding_principal
         FROM loans l
         JOIN customers c ON c.id = l.customer_id
         LEFT JOIN \`groups\` g ON g.id = l.group_id
         JOIN loan_schedules ls ON ls.loan_id = l.id
         WHERE l.center_id IN (?) AND l.status IN ('ACTIVE', 'OVERDUE')
           AND ls.status IN ('PENDING', 'PARTIAL', 'OVERDUE')
           AND ls.installment_no = (
             SELECT MIN(s2.installment_no) FROM loan_schedules s2
             WHERE s2.loan_id = l.id AND s2.status IN ('PENDING', 'PARTIAL', 'OVERDUE')
           )
         ORDER BY ls.due_date ASC, c.full_name ASC`,
        [centerIds]
      );
      dueLoans = rows;
    }

    res.json({ centers, dueLoans });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * AGENT: Batch sync offline billing receipts queued on mobile device.
 */
async function syncOfflineCollections(req, res) {
  const { items = [] } = req.body;
  const results = [];

  for (const item of items) {
    try {
      const mockReq = { user: req.user, body: item };
      let payload;
      const mockRes = {
        status: () => mockRes,
        json: (data) => { payload = data; }
      };
      await collectEmiPayment(mockReq, mockRes);
      results.push({ clientOfflineId: item.clientOfflineId, status: 'SYNCED', receipt: payload?.receipt });
    } catch (err) {
      results.push({ clientOfflineId: item.clientOfflineId, status: 'FAILED', error: err.message });
    }
  }

  res.json({ syncedCount: results.filter((r) => r.status === 'SYNCED').length, results });
}

/**
 * AGENT: Submit end-of-day cash handover.
 */
async function submitCashHandover(req, res) {
  try {
    const { handedOverAmount, remarks = '' } = req.body;
    const today = new Date().toISOString().slice(0, 10);

    const [sumRows] = await pool.query(
      `SELECT COALESCE(SUM(amount_paid), 0) AS cash_total
       FROM billing_receipts
       WHERE collected_by = ? AND payment_mode = 'CASH' AND DATE(collected_at) = ?`,
      [req.user.id, today]
    );

    const systemCash = Number(sumRows[0].cash_total || 0);
    const handoverNo = `HO-${req.user.employee_code}-${Date.now().toString().slice(-5)}`;

    const [ins] = await pool.query(
      `INSERT INTO cash_handovers
        (handover_no, branch_id, agent_user_id, collection_date, system_cash_total, handed_over_amount, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [handoverNo, req.user.branch_id, req.user.id, today, systemCash, Number(handedOverAmount), remarks]
    );

    res.status(201).json({ id: ins.insertId, handoverNo, systemCash, handedOverAmount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/**
 * ADMIN: Live mobile KPIs, pending approvals, overdue alerts, and handover verification.
 */
async function getAdminMobileOverview(req, res) {
  try {
    const branchId = req.user.branch_id;
    const [[kpis]] = await pool.query(
      `SELECT
        (SELECT COALESCE(SUM(amount_paid), 0) FROM billing_receipts WHERE branch_id = ? AND DATE(collected_at) = CURDATE()) AS today_collection,
        (SELECT COALESCE(SUM(principal_amount), 0) FROM loans WHERE branch_id = ? AND MONTH(disbursement_date) = MONTH(CURDATE())) AS month_disbursement,
        (SELECT COUNT(*) FROM loans WHERE branch_id = ? AND status = 'PENDING_APPROVAL') AS pending_approvals,
        (SELECT COUNT(*) FROM loans WHERE branch_id = ? AND status = 'OVERDUE') AS overdue_loans`,
      [branchId, branchId, branchId, branchId]
    );

    const [pendingLoans] = await pool.query(
      `SELECT l.id, l.loan_no, l.loan_category, l.principal_amount, l.tenure, l.repayment_frequency,
              c.full_name AS customer_name, g.group_name, l.created_at
       FROM loans l
       JOIN customers c ON c.id = l.customer_id
       LEFT JOIN \`groups\` g ON g.id = l.group_id
       WHERE l.branch_id = ? AND l.status = 'PENDING_APPROVAL'
       ORDER BY l.created_at DESC LIMIT 20`,
      [branchId]
    );

    const [pendingHandovers] = await pool.query(
      `SELECT ch.*, u.full_name AS agent_name, u.employee_code
       FROM cash_handovers ch
       JOIN users u ON u.id = ch.agent_user_id
       WHERE ch.branch_id = ? AND ch.status = 'SUBMITTED'
       ORDER BY ch.created_at DESC`,
      [branchId]
    );

    res.json({ kpis, pendingLoans, pendingHandovers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function verifyCashHandover(req, res) {
  try {
    const { handoverId } = req.params;
    const { status } = req.body; // 'VERIFIED' | 'DISCREPANCY'
    await withTransaction(async (conn) => {
      await conn.query(
        `UPDATE cash_handovers SET status = ?, verified_by = ?, verified_at = NOW() WHERE id = ?`,
        [status, req.user.id, handoverId]
      );
    });
    res.json({ handoverId, status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = {
  getAgentTodayRoute,
  syncOfflineCollections,
  submitCashHandover,
  getAdminMobileOverview,
  verifyCashHandover
};
