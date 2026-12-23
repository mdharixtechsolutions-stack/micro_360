import crypto from 'node:crypto';
import db from './db.js';

export const DASHBOARD_WIDGETS = [
  { key: 'group_active_loans', label: 'Active Group Loans' },
  { key: 'group_closed_loans', label: 'Closed Group Loans' },
  { key: 'group_total_members', label: 'Total Members' },
  { key: 'group_total_groups', label: 'Total Groups' },
  { key: 'group_active_groups', label: 'Active Groups' },
  { key: 'group_today_collection', label: 'Group Today Collection' },
  { key: 'group_outstanding', label: 'Group Outstanding' },
  { key: 'individual_active_loans', label: 'Active Individual Loans' },
  { key: 'individual_closed_loans', label: 'Closed Individual Loans' },
  { key: 'individual_total_customers', label: 'Total Customers' },
  { key: 'individual_today_collection', label: 'Individual Today Collection' },
  { key: 'individual_monthly_interest', label: 'Monthly Interest Loans' },
  { key: 'individual_outstanding', label: 'Individual Outstanding' },
  { key: 'cash_balance', label: 'Cash in Hand Balance' },
  { key: 'bank_balance', label: 'Bank Account Balance' },
  { key: 'portfolio_intelligence', label: 'Portfolio Intelligence, PAR, and Today Dues' },
  { key: 'risk_alerts', label: 'Collection Risk Alerts' },
  { key: 'agent_summary', label: 'Agent Collection Summary' },
  { key: 'branch_performance', label: 'Live Branch Performance' }
];

// Keep tokens valid across server restarts when a stable secret is configured.
const SESSION_SECRET = process.env.SESSION_SECRET || process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({
    ...payload,
    exp: Date.now() + 12 * 60 * 60 * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!parsed.exp || Date.now() > parsed.exp) return null;
  return parsed;
}

export function isWithinLoginWindow(fromTime = '00:00', toTime = '23:59') {
  const from = String(fromTime || '00:00').trim();
  const to = String(toTime || '23:59').trim();
  if (!from || !to || (from === '00:00' && (to === '23:59' || to === '00:00'))) return true;
  const now = new Date();
  const cur = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  if (from <= to) {
    return cur >= from && cur <= to;
  }
  // Overnight shift window (e.g. 22:00 to 06:00)
  return cur >= from || cur <= to;
}

export function resolveEffectiveScope(user) {
  if (!user) return 'OWN';
  const roleCode = String(user.role_code || '').toUpperCase();
  if (roleCode === 'SUPER_ADMIN') return 'ALL_BRANCHES';
  const raw = String(user.data_scope || '').toUpperCase();
  if (['OWN', 'BRANCH', 'ALL_BRANCHES'].includes(raw)) return raw;
  return roleCode === 'COLLECTION_AGENT' ? 'OWN' : 'BRANCH';
}

export function buildScopeFilter(user, {
  branchCol = 'branch_id',
  ownerCols = ['staff_id', 'created_by'],
  requestedBranchId = '',
  allowCustomOwnerSql = null
} = {}) {
  const effectiveScope = resolveEffectiveScope(user);
  const clauses = [];
  const params = [];

  if (effectiveScope === 'ALL_BRANCHES') {
    if (requestedBranchId && String(requestedBranchId).toLowerCase() !== 'all') {
      clauses.push(`${branchCol} = ?`);
      params.push(Number(requestedBranchId));
    }
    return {
      effectiveScope,
      effectiveBranchId: requestedBranchId ? String(requestedBranchId) : '',
      sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '',
      params
    };
  }

  if (user?.branch_id) {
    clauses.push(`${branchCol} = ?`);
    params.push(Number(user.branch_id));
  }

  if (effectiveScope === 'OWN') {
    if (typeof allowCustomOwnerSql === 'function') {
      const custom = allowCustomOwnerSql(user);
      if (custom?.clause) {
        clauses.push(`(${custom.clause})`);
        if (Array.isArray(custom.params)) params.push(...custom.params);
      }
    } else if (Array.isArray(ownerCols) && ownerCols.length > 0) {
      const orParts = ownerCols.map((col) => `${col} = ?`);
      clauses.push(`(${orParts.join(' OR ')})`);
      ownerCols.forEach(() => params.push(Number(user.id)));
    }
  }

  return {
    effectiveScope,
    effectiveBranchId: user?.branch_id ? String(user.branch_id) : '',
    sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '',
    params
  };
}

export function loadUserWithPermissions(staffId) {
  const user = db.prepare(`
    SELECT s.id, s.employee_code, s.username, s.full_name, s.mobile, s.email, s.branch_id, s.role_id,
           s.login_time_from, s.login_time_to, s.status,
           COALESCE(NULLIF(s.data_scope, ''), '') AS staff_data_scope,
           COALESCE(NULLIF(r.data_scope, ''), '') AS role_data_scope,
           COALESCE(
             NULLIF(s.data_scope, ''),
             NULLIF(r.data_scope, ''),
             CASE r.role_code
               WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES'
               WHEN 'COLLECTION_AGENT' THEN 'OWN'
               ELSE 'BRANCH'
             END
           ) AS data_scope,
           r.role_code, r.role_name, b.branch_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE s.id = ?
  `).get(staffId);

  if (!user || user.status !== 'ACTIVE') return null;

  user.data_scope = resolveEffectiveScope(user);

  const perms = db.prepare(`
    SELECT module_key, can_create, can_view, can_edit, can_delete
    FROM role_permissions
    WHERE role_id = ?
  `).all(user.role_id);

  const permissionMap = {};
  for (const p of perms) {
    permissionMap[p.module_key] = {
      create: Boolean(p.can_create),
      view: Boolean(p.can_view),
      edit: Boolean(p.can_edit),
      delete: Boolean(p.can_delete)
    };
  }

  const screenRows = db.prepare(`
    SELECT screen_key, has_access, can_create, can_view, can_edit, can_delete
    FROM staff_screen_permissions
    WHERE staff_id = ?
  `).all(user.id);

  const screenPermissions = {};
  if (screenRows.length > 0 && user.role_code !== 'SUPER_ADMIN') {
    const rolled = {};
    for (const sr of screenRows) {
      const acc = Boolean(sr.has_access);
      screenPermissions[sr.screen_key] = {
        access: acc,
        create: acc && Boolean(sr.can_create),
        view: acc && Boolean(sr.can_view),
        edit: acc && Boolean(sr.can_edit),
        delete: acc && Boolean(sr.can_delete)
      };
      const modKey = sr.screen_key.split('.')[0];
      if (!rolled[modKey]) {
        rolled[modKey] = { create: false, view: false, edit: false, delete: false };
      }
      if (acc) {
        if (sr.can_view) rolled[modKey].view = true;
        if (sr.can_create) rolled[modKey].create = true;
        if (sr.can_edit) rolled[modKey].edit = true;
        if (sr.can_delete) rolled[modKey].delete = true;
      }
    }
    for (const modKey of Object.keys(permissionMap)) {
      permissionMap[modKey] = rolled[modKey] || { create: false, view: false, edit: false, delete: false };
    }
    for (const modKey of Object.keys(rolled)) {
      permissionMap[modKey] = rolled[modKey];
    }
  }

  const dashboardRows = db.prepare('SELECT widget_key, can_view FROM staff_dashboard_permissions WHERE staff_id = ?').all(user.id);
  const dashboardPermissions = Object.fromEntries(DASHBOARD_WIDGETS.map(({ key }) => {
    const saved = dashboardRows.find((row) => row.widget_key === key);
    return [key, saved ? Boolean(saved.can_view) : true];
  }));

  return { user, permissions: permissionMap, screenPermissions, dashboardPermissions };
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const decoded = verifyToken(header.slice(7));
  if (!decoded?.staffId) {
    return res.status(401).json({ error: 'Session expired or invalid token' });
  }
  const loaded = loadUserWithPermissions(decoded.staffId);
  if (!loaded) {
    return res.status(401).json({ error: 'Account inactive or not found' });
  }
  req.user = loaded.user;
  req.permissions = loaded.permissions;
  req.screenPermissions = loaded.screenPermissions;
  req.dashboardPermissions = loaded.dashboardPermissions;
  next();
}

export function requirePerm(moduleKey, action) {
  return (req, res, next) => {
    if (req.user?.role_code === 'SUPER_ADMIN') return next();
    const modPerm = req.permissions?.[moduleKey];
    if (!modPerm || !modPerm[action]) {
      return res.status(403).json({ error: `Access denied for ${moduleKey}:${action}` });
    }
    next();
  };
}
