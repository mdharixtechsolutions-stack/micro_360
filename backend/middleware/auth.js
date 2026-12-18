const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'micro360-change-in-production';

/**
 * Verifies Bearer JWT token and loads user role + module permissions.
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication token required' });
    }

    const token = authHeader.slice(7);
    const decoded = jwt.verify(token, JWT_SECRET);

    const [users] = await pool.query(
      `SELECT u.id, u.branch_id, u.role_id, u.employee_code, u.full_name, u.mobile, u.is_active,
              r.role_code, r.role_name, r.app_scope, b.branch_code, b.branch_name, b.receipt_prefix
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN branches b ON b.id = u.branch_id
       WHERE u.id = ? LIMIT 1`,
      [decoded.userId]
    );

    if (!users.length || !users[0].is_active) {
      return res.status(401).json({ error: 'Account inactive or not found' });
    }

    const [perms] = await pool.query(
      `SELECT module_key, can_view, can_create, can_edit, can_approve, can_export
       FROM role_permissions WHERE role_id = ?`,
      [users[0].role_id]
    );

    req.user = users[0];
    req.permissions = perms.reduce((acc, row) => {
      acc[row.module_key] = row;
      return acc;
    }, {});

    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Enforces module-level RBAC permission (e.g. authorize('entry', 'can_create')).
 */
function authorize(moduleKey, action = 'can_view') {
  return (req, res, next) => {
    if (req.user?.role_code === 'SUPER_ADMIN') {
      return next();
    }
    const perm = req.permissions?.[moduleKey];
    if (!perm || !perm[action]) {
      return res.status(403).json({ error: `Permission denied for ${moduleKey}:${action}` });
    }
    next();
  };
}

/**
 * Restricts route to specific role codes (e.g. ['SUPER_ADMIN', 'BRANCH_MANAGER']).
 */
function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user?.role_code)) {
      return res.status(403).json({ error: 'Role not authorized for this resource' });
    }
    next();
  };
}

module.exports = { authenticate, authorize, requireRoles, JWT_SECRET };
