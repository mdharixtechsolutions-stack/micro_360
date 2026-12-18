const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { JWT_SECRET } = require('../middleware/auth');

async function login(req, res) {
  try {
    const { mobile, employeeCode, password } = req.body;
    if ((!mobile && !employeeCode) || !password) {
      return res.status(400).json({ error: 'Mobile/Employee Code and password are required' });
    }

    const [rows] = await pool.query(
      `SELECT u.*, r.role_code, r.role_name, r.app_scope,
              b.branch_code, b.branch_name, b.receipt_prefix
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN branches b ON b.id = u.branch_id
       WHERE (u.mobile = ? OR u.employee_code = ?) LIMIT 1`,
      [mobile || '', employeeCode || '']
    );

    if (!rows.length || !rows[0].is_active) {
      return res.status(401).json({ error: 'Invalid credentials or inactive account' });
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const [permissions] = await pool.query(
      `SELECT module_key, can_view, can_create, can_edit, can_approve, can_export
       FROM role_permissions WHERE role_id = ?`,
      [user.role_id]
    );

    const [centers] = await pool.query(
      `SELECT c.id, c.center_code, c.center_name, c.village_area, c.meeting_day
       FROM agent_center_mappings acm
       JOIN areas_centers c ON c.id = acm.center_id
       WHERE acm.agent_user_id = ? AND acm.is_active = 1`,
      [user.id]
    );

    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);

    const token = jwt.sign(
      { userId: user.id, branchId: user.branch_id, roleCode: user.role_code },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        employeeCode: user.employee_code,
        fullName: user.full_name,
        mobile: user.mobile,
        roleCode: user.role_code,
        roleName: user.role_name,
        appScope: user.app_scope,
        branchId: user.branch_id,
        branchCode: user.branch_code,
        branchName: user.branch_name,
        receiptPrefix: user.receipt_prefix,
        mappedCenters: centers
      },
      permissions
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = { login };
