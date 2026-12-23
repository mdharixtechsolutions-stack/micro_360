import express from 'express';
import db, { runInTransaction } from '../db.js';
import {
  hashPassword, verifyPassword, signToken, loadUserWithPermissions,
  requireAuth, requirePerm, isWithinLoginWindow, buildScopeFilter, resolveEffectiveScope, DASHBOARD_WIDGETS
} from '../auth.js';
import { calculateLoanSchedule, recalculateEditedSchedule, round2 } from '../calc.js';
import { generatePrefixedCode } from '../prefixes.js';
import { assertValidKycFields, cleanAadhaar, cleanMobile, isValidMobile, isValidPan, logAudit } from '../audit.js';

const router = express.Router();

function assertValidCustomerDob(dob) {
  if (!dob) return;
  const value = String(dob).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const parsed = match ? new Date(`${value}T00:00:00.000Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value || value > new Date().toISOString().slice(0, 10)) {
    throw new Error('Date of birth must be a valid date and cannot be in the future');
  }
}

// ============================================================================
// 1. AUTHENTICATION & FIRST-RUN SUPER ADMIN CLAIM
// ============================================================================
router.get('/auth/branches', (_req, res) => {
  const branches = db.prepare(
    "SELECT id, branch_code, branch_name FROM branches WHERE status = 'ACTIVE' ORDER BY id ASC"
  ).all();
  res.json(branches);
});

function getPublicBranding() {
  try {
    const row = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'company_profile'").get();
    const prof = row ? JSON.parse(row.setting_value) : {};
    return {
      companyName: prof.companyName || 'Micro360 Micro Finance Services',
      logoData: prof.logoData || prof.logoUrl || '',
      financeType: String(prof.financeType || 'BOTH').toUpperCase()
    };
  } catch {
    return { companyName: 'Micro360 Micro Finance Services', logoData: '', financeType: 'BOTH' };
  }
}

router.get('/public/branding', (_req, res) => {
  res.json(getPublicBranding());
});

router.get('/auth/status', (_req, res) => {
  const adminRole = db.prepare("SELECT id FROM roles WHERE role_code = 'SUPER_ADMIN'").get();
  const hasAdmin = adminRole
    ? db.prepare('SELECT COUNT(*) AS cnt FROM staff WHERE role_id = ?').get(adminRole.id).cnt > 0
    : false;
  const branches = db.prepare(
    "SELECT id, branch_code, branch_name FROM branches WHERE status = 'ACTIVE' ORDER BY id ASC"
  ).all();
  res.json({ needsInitialSetup: !hasAdmin, branches, branding: getPublicBranding() });
});

router.post('/auth/setup-admin', (req, res) => {
  try {
    const { fullName, username = '', mobile, email = '', password, branchId = null } = req.body || {};
    if (!fullName || !mobile || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Full name, mobile, and password (min 6 chars) are required' });
    }

    const result = runInTransaction((tx) => {
      const adminRole = tx.prepare("SELECT id FROM roles WHERE role_code = 'SUPER_ADMIN'").get();
      const existingAdmin = tx.prepare('SELECT COUNT(*) AS cnt FROM staff WHERE role_id = ?').get(adminRole.id).cnt;
      if (existingAdmin > 0) {
        throw new Error('Initial Super Admin is already configured. Please sign in.');
      }

      // Ensure at least one default Head Office branch exists so Master forms are immediately ready
      let branch = branchId
        ? tx.prepare('SELECT id FROM branches WHERE id = ?').get(Number(branchId))
        : tx.prepare('SELECT id FROM branches LIMIT 1').get();
      if (!branch) {
        const brRes = tx.prepare(`
          INSERT INTO branches (branch_code, branch_name, address, contact_number, manager_name, receipt_prefix, status)
          VALUES ('BR-HO', 'Head Office Branch', 'Main Financial District', ?, ?, 'M360', 'ACTIVE')
        `).run(mobile.trim(), fullName.trim());
        branch = { id: brRes.lastInsertRowid };
      }

      const pwdHash = hashPassword(password);
      const empCode = generatePrefixedCode(tx, 'staff', 'staff', 'employee_code');
      const resolvedUsername = String(username || mobile).trim();
      const ins = tx.prepare(`
        INSERT INTO staff (employee_code, username, full_name, mobile, email, branch_id, role_id, password_hash, login_time_from, login_time_to, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, '00:00', '23:59', 'ACTIVE')
      `).run(empCode, resolvedUsername, fullName.trim(), mobile.trim(), email.trim(), branch.id, adminRole.id, pwdHash);

      return ins.lastInsertRowid;
    });

    const loaded = loadUserWithPermissions(result);
    const token = signToken({ staffId: loaded.user.id });
    res.status(201).json({
      token,
      user: loaded.user,
      permissions: loaded.permissions,
      screenPermissions: loaded.screenPermissions,
      dashboardPermissions: loaded.dashboardPermissions
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/auth/login', (req, res) => {
  const { identifier, username, password, branchId = '', requireBranchMatch = false } = req.body || {};
  const loginKey = String(username || identifier || '').trim();
  if (!loginKey || !password) {
    return res.status(400).json({ error: 'Username / Staff ID and Password are required' });
  }

  const staffRow = db.prepare(`
    SELECT s.id, s.employee_code, s.username, s.full_name, s.password_hash, s.status,
           s.branch_id, s.data_scope, s.login_time_from, s.login_time_to,
           r.role_code,
           COALESCE(NULLIF(r.data_scope, ''),
             CASE r.role_code WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES' WHEN 'COLLECTION_AGENT' THEN 'OWN' ELSE 'BRANCH' END
           ) AS role_data_scope,
           b.branch_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE LOWER(s.username) = LOWER(?) OR s.mobile = ? OR UPPER(s.employee_code) = UPPER(?)
  `).get(loginKey, loginKey, loginKey);

  if (!staffRow || !verifyPassword(password, staffRow.password_hash)) {
    return res.status(401).json({ error: 'Invalid Username / Staff ID or Password.' });
  }

  if (staffRow.status !== 'ACTIVE') {
    return res.status(403).json({ error: 'Your staff account is inactive. Please contact Super Admin.' });
  }

  const effectiveScope = resolveEffectiveScope({
    role_code: staffRow.role_code,
    data_scope: staffRow.data_scope || staffRow.role_data_scope
  });

  if (staffRow.role_code !== 'SUPER_ADMIN' && effectiveScope !== 'ALL_BRANCHES' && staffRow.branch_id) {
    if (branchId && Number(branchId) !== Number(staffRow.branch_id)) {
      return res.status(403).json({
        error: `Your account is assigned to ${staffRow.branch_name || 'another branch'}. Please select your assigned branch.`
      });
    }
    if (requireBranchMatch && !branchId) {
      return res.status(403).json({
        error: `Please select your assigned branch (${staffRow.branch_name || 'Assigned Branch'}) to sign in.`
      });
    }
  }

  if (staffRow.role_code !== 'SUPER_ADMIN' && !isWithinLoginWindow(staffRow.login_time_from, staffRow.login_time_to)) {
    return res.status(403).json({
      error: `Login allowed only between ${staffRow.login_time_from} and ${staffRow.login_time_to}.`
    });
  }

  const loaded = loadUserWithPermissions(staffRow.id);
  if (!loaded) {
    return res.status(403).json({ error: 'Staff profile could not be activated. Contact Super Admin.' });
  }
  const token = signToken({ staffId: loaded.user.id });
  res.json({
    token,
    user: loaded.user,
    permissions: loaded.permissions,
    screenPermissions: loaded.screenPermissions,
    dashboardPermissions: loaded.dashboardPermissions,
    selectedBranchId: branchId ? String(branchId) : (loaded.user.branch_id ? String(loaded.user.branch_id) : '')
  });
});

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({
    user: req.user,
    permissions: req.permissions,
    screenPermissions: req.screenPermissions,
    dashboardPermissions: req.dashboardPermissions
  });
});

router.post('/auth/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Valid current password and new password (min 6 chars) required' });
  }
  const row = db.prepare('SELECT password_hash FROM staff WHERE id = ?').get(req.user.id);
  if (!verifyPassword(currentPassword, row.password_hash)) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.user.id);
  res.json({ ok: true });
});

// ============================================================================
// 2. MASTER MODULE (Branches, Locations, Groups, Schemes + Editable Schedules)
// ============================================================================
router.get('/master/branches', requireAuth, (_req, res) => {
  res.json(db.prepare('SELECT * FROM branches ORDER BY id ASC').all());
});

router.post('/master/branches', requireAuth, requirePerm('master', 'create'), (req, res) => {
  try {
    const { branchName, address, contactNumber, managerName = '', receiptPrefix = 'M360', status = 'ACTIVE' } = req.body || {};
    if (!branchName || !address || !contactNumber) {
      return res.status(400).json({ error: 'Branch name, address, and contact number are required' });
    }
    const code = `BR-${Date.now().toString().slice(-4)}`;
    const ins = db.prepare(`
      INSERT INTO branches (branch_code, branch_name, address, contact_number, manager_name, receipt_prefix, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(code, branchName.trim(), address.trim(), contactNumber.trim(), managerName.trim(), receiptPrefix.trim().toUpperCase(), status);
    res.status(201).json(db.prepare('SELECT * FROM branches WHERE id = ?').get(ins.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/master/holidays', requireAuth, (_req, res) => {
  res.json(db.prepare('SELECT * FROM collection_holidays ORDER BY holiday_date ASC').all());
});

router.get('/master/holiday-settings', requireAuth, (_req, res) => {
  const row = db.prepare('SELECT skip_sundays FROM collection_calendar_settings WHERE id = 1').get();
  res.json({ skipSundays: row ? Boolean(row.skip_sundays) : true });
});

router.put('/master/holiday-settings', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  const skipSundays = req.body?.skipSundays ? 1 : 0;
  db.prepare(`
    INSERT INTO collection_calendar_settings (id, skip_sundays, updated_by, updated_at)
    VALUES (1, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET skip_sundays = excluded.skip_sundays, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).run(skipSundays, req.user.id);
  res.json({ skipSundays: Boolean(skipSundays) });
});

router.post('/master/holidays', requireAuth, requirePerm('master', 'create'), (req, res) => {
  const { holidayDate, holidayName, notes = '' } = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(holidayDate || '')) || !String(holidayName || '').trim()) {
    return res.status(400).json({ error: 'Holiday date and name are required.' });
  }
  try {
    const ins = db.prepare('INSERT INTO collection_holidays (holiday_date, holiday_name, notes, created_by) VALUES (?, ?, ?, ?)')
      .run(holidayDate, String(holidayName).trim(), String(notes).trim(), req.user.id);
    res.status(201).json(db.prepare('SELECT * FROM collection_holidays WHERE id = ?').get(ins.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/master/holidays/:id', requireAuth, requirePerm('master', 'delete'), (req, res) => {
  db.prepare('DELETE FROM collection_holidays WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.put('/master/branches/:id', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  const { branchName, address, contactNumber, managerName, receiptPrefix, status } = req.body || {};
  db.prepare(`
    UPDATE branches SET branch_name = ?, address = ?, contact_number = ?, manager_name = ?, receipt_prefix = ?, status = ?
    WHERE id = ?
  `).run(branchName, address, contactNumber, managerName || '', receiptPrefix || 'M360', status, req.params.id);
  res.json(db.prepare('SELECT * FROM branches WHERE id = ?').get(req.params.id));
});

router.get('/master/branch-links/:branchId', requireAuth, (req, res) => {
  const scope = resolveEffectiveScope(req.user);
  const bId = scope === 'ALL_BRANCHES' ? req.params.branchId : (req.user.branch_id ? String(req.user.branch_id) : req.params.branchId);
  const hasBranch = bId && bId !== 'all';
  const locations = hasBranch
    ? db.prepare("SELECT * FROM locations WHERE status = 'ACTIVE' AND (branch_id = ? OR branch_id IS NULL) ORDER BY location_name").all(Number(bId))
    : db.prepare("SELECT * FROM locations WHERE status = 'ACTIVE' ORDER BY location_name").all();
  let grpSql = "SELECT * FROM groups_master WHERE status = 'ACTIVE'";
  const grpParams = [];
  if (hasBranch) {
    grpSql += ' AND branch_id = ?';
    grpParams.push(Number(bId));
  }
  if (scope === 'OWN') {
    grpSql += ' AND (staff_id = ? OR EXISTS (SELECT 1 FROM loans l WHERE l.group_id = groups_master.id AND (l.staff_id = ? OR l.created_by = ?)))';
    grpParams.push(Number(req.user.id), Number(req.user.id), Number(req.user.id));
  }
  grpSql += ' ORDER BY group_name';
  const groups = db.prepare(grpSql).all(...grpParams);
  res.json({ locations, groups });
});

router.get('/master/locations', requireAuth, requirePerm('master', 'view'), (req, res) => {
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: [],
    requestedBranchId: branchId,
    allowCustomOwnerSql: () => null
  });
  let sql = `
    SELECT l.*, b.branch_name
    FROM locations l
    LEFT JOIN branches b ON b.id = l.branch_id
    WHERE 1=1 ${scope.sql}
    ORDER BY l.id DESC
  `;
  res.json(db.prepare(sql).all(...scope.params));
});

router.get('/master/locations/next-id', requireAuth, (_req, res) => {
  res.json({ locationCode: generatePrefixedCode(db, 'location', 'locations', 'location_code') });
});

router.post('/master/locations', requireAuth, requirePerm('master', 'create'), (req, res) => {
  try {
    const { locationCode = '', branchId = null, locationName, state, district, city, pincode, status = 'ACTIVE' } = req.body || {};
    if (!locationName || !state || !district || !city || !pincode) {
      return res.status(400).json({ error: 'All location fields are required' });
    }
    const resolvedBranchId = branchId ? Number(branchId) : (db.prepare('SELECT id FROM branches LIMIT 1').get()?.id || null);
    const cleanCode = String(locationCode || '').trim().toUpperCase();
    const taken = cleanCode && db.prepare('SELECT 1 FROM locations WHERE location_code = ?').get(cleanCode);
    const code = (cleanCode && !taken)
      ? cleanCode
      : generatePrefixedCode(db, 'location', 'locations', 'location_code');
    const ins = db.prepare(`
      INSERT INTO locations (location_code, branch_id, location_name, state, district, city, pincode, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(code, resolvedBranchId, locationName.trim(), state.trim(), district.trim(), city.trim(), pincode.trim(), status);
    res.status(201).json(db.prepare('SELECT l.*, b.branch_name FROM locations l LEFT JOIN branches b ON b.id = l.branch_id WHERE l.id = ?').get(ins.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/master/locations/:id', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  const { branchId = null, locationName, state, district, city, pincode, status } = req.body || {};
  db.prepare(`
    UPDATE locations SET branch_id = ?, location_name = ?, state = ?, district = ?, city = ?, pincode = ?, status = ?
    WHERE id = ?
  `).run(branchId ? Number(branchId) : null, locationName, state, district, city, pincode, status, req.params.id);
  res.json(db.prepare('SELECT l.*, b.branch_name FROM locations l LEFT JOIN branches b ON b.id = l.branch_id WHERE l.id = ?').get(req.params.id));
});

router.delete('/master/locations/:id', requireAuth, requirePerm('master', 'delete'), (req, res) => {
  try {
    db.prepare('DELETE FROM locations WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Location is linked to groups or customers and cannot be deleted' });
  }
});

router.get('/master/groups', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'g.branch_id',
    requestedBranchId: branchId,
    allowCustomOwnerSql: (u) => ({
      clause: 'g.staff_id = ? OR EXISTS (SELECT 1 FROM loans l_g WHERE l_g.group_id = g.id AND (l_g.staff_id = ? OR l_g.created_by = ?))',
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  const groups = db.prepare(`
    SELECT g.*, b.branch_name, l.location_name, c.full_name AS leader_name,
           st.full_name AS staff_name, st.employee_code AS staff_code,
           (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id AND gm.status = 'ACTIVE') AS active_member_count
    FROM groups_master g
    JOIN branches b ON b.id = g.branch_id
    JOIN locations l ON l.id = g.location_id
    LEFT JOIN customers c ON c.id = g.leader_customer_id
    LEFT JOIN staff st ON st.id = g.staff_id
    WHERE 1=1 ${scope.sql}
    ORDER BY g.id DESC
  `).all(...scope.params);
  res.json(groups);
});

router.post('/master/groups/bulk-import', requireAuth, requirePerm('master', 'create'), (req, res) => {
  try {
    const { rows = [], defaultBranchId = null, defaultLocationId = null } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No group rows provided for bulk import' });
    }
    const today = new Date().toISOString().slice(0, 10);
    const branches = db.prepare('SELECT id, branch_code, branch_name FROM branches').all();
    const locations = db.prepare('SELECT id, location_code, location_name, branch_id FROM locations').all();
    const staffList = db.prepare('SELECT id, employee_code, full_name FROM staff').all();

    const errors = [];
    const createdGroups = [];

    runInTransaction((tx) => {
      rows.forEach((raw, idx) => {
        const rowNum = Number(raw._rowNum || idx + 2);
        const groupName = String(raw.groupName || raw.group_name || raw['Group Name'] || '').trim();
        const branchRef = String(raw.branch || raw.branchName || raw.branch_name || raw.branchCode || raw.Branch || '').trim();
        const locationRef = String(raw.location || raw.locationName || raw.location_name || raw.locationCode || raw.Location || '').trim();
        const staffRef = String(raw.staff || raw.staffCode || raw.staff_name || raw.Staff || '').trim();
        const colTypeRaw = String(raw.collectionType || raw.collection_type || raw['Collection Type'] || 'WEEKLY').trim().toUpperCase();
        const collectionDay = String(raw.collectionDay || raw.collection_day || raw['Collection Day'] || 'Monday').trim() || 'Monday';
        const meetingPlace = String(raw.meetingPlace || raw.meeting_place || raw['Meeting Place'] || '').trim();
        const grtRaw = String(raw.grtStage || raw.grt_stage || raw['GRT Stage'] || 'GRT_1').trim().toUpperCase().replace(/\s+/g, '_');

        const rowErrs = [];
        if (!groupName) rowErrs.push('Group Name is required');

        const validColTypes = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'];
        if (!validColTypes.includes(colTypeRaw)) {
          rowErrs.push(`Invalid Collection Type "${colTypeRaw}" (use DAILY, WEEKLY, BIWEEKLY, or MONTHLY)`);
        }
        const validGrt = ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'];
        const resolvedGrt = validGrt.includes(grtRaw) ? grtRaw : 'GRT_1';

        const matchedBranch = branchRef
          ? branches.find((b) => b.branch_name.toLowerCase() === branchRef.toLowerCase() || b.branch_code.toLowerCase() === branchRef.toLowerCase())
          : branches.find((b) => Number(b.id) === Number(defaultBranchId || req.user.branch_id || branches[0]?.id));

        const matchedLoc = locationRef
          ? locations.find((l) => l.location_name.toLowerCase() === locationRef.toLowerCase() || l.location_code.toLowerCase() === locationRef.toLowerCase())
          : locations.find((l) => Number(l.id) === Number(defaultLocationId || locations[0]?.id));

        if (!matchedBranch) rowErrs.push(`Unknown Branch "${branchRef || 'default'}"`);
        if (!matchedLoc) rowErrs.push(`Unknown Location "${locationRef || 'default'}"`);

        const matchedStaff = staffRef
          ? staffList.find((s) => s.employee_code.toLowerCase() === staffRef.toLowerCase() || s.full_name.toLowerCase() === staffRef.toLowerCase())
          : null;

        if (rowErrs.length > 0) {
          errors.push({ rowNumber: rowNum, label: groupName || `Row ${rowNum}`, errors: rowErrs });
          return;
        }

        const dupName = tx.prepare('SELECT id FROM groups_master WHERE LOWER(group_name) = LOWER(?) AND branch_id = ?').get(groupName, matchedBranch.id);
        if (dupName) {
          errors.push({ rowNumber: rowNum, label: groupName, errors: [`Group "${groupName}" already exists in ${matchedBranch.branch_name}`] });
          return;
        }

        const code = generatePrefixedCode(tx, 'group', 'groups_master', 'group_code');
        const ins = tx.prepare(`
          INSERT INTO groups_master
            (group_code, group_name, members_count, branch_id, location_id, staff_id,
             collection_type, collection_day, meeting_place, grt_stage, grt_special_flow, grt_remarks, grt_updated_at, status)
          VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'NO', 'Bulk CSV/Excel Import', ?, 'ACTIVE')
        `).run(
          code, groupName, matchedBranch.id, matchedLoc.id, matchedStaff?.id || req.user.id,
          colTypeRaw, collectionDay, meetingPlace, resolvedGrt, today
        );
        createdGroups.push(tx.prepare('SELECT * FROM groups_master WHERE id = ?').get(ins.lastInsertRowid));
      });

      if (createdGroups.length > 0) {
        logAudit(tx, {
          actorId: req.user.id,
          actorName: req.user.full_name,
          actorRole: req.user.role_code,
          branchId: req.user.branch_id,
          moduleKey: 'master',
          actionType: 'IMPORT',
          entityType: 'GROUP_BULK',
          entityId: `${createdGroups.length} groups`,
          summary: `Bulk imported ${createdGroups.length} group(s) (${errors.length} skipped)`
        });
      }
    });

    res.json({
      importedCount: createdGroups.length,
      skippedCount: errors.length,
      errors,
      created: createdGroups
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/master/groups/:id/members', requireAuth, (req, res) => {
  const members = db.prepare(`
    SELECT gm.id AS membership_id, gm.member_role, gm.joined_date, gm.status AS membership_status,
           c.*
    FROM group_members gm
    JOIN customers c ON c.id = gm.customer_id
    WHERE gm.group_id = ?
    ORDER BY CASE gm.member_role WHEN 'LEADER' THEN 1 ELSE 2 END, c.full_name
  `).all(req.params.id);
  res.json(members);
});

router.get('/master/groups/next-id', requireAuth, (_req, res) => {
  res.json({ groupCode: generatePrefixedCode(db, 'group', 'groups_master', 'group_code') });
});

router.post('/master/groups', requireAuth, requirePerm('master', 'create'), (req, res) => {
  try {
    const {
      groupCode = '', groupName, membersCount = 0, branchId, locationId, leaderCustomerId = null, staffId = null,
      collectionType = 'WEEKLY', collectionDay = 'Monday', meetingPlace = '',
      grtStage = 'GRT_1', grtSpecialFlow = 'NO', grtRemarks = '',
      memberIds = [], status = 'ACTIVE'
    } = req.body || {};

    if (!groupName || !locationId) {
      return res.status(400).json({ error: 'Group name and location are required' });
    }

    const validStage = ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'].includes(String(grtStage || '').toUpperCase())
      ? String(grtStage).toUpperCase()
      : 'GRT_1';
    const validSpecial = String(grtSpecialFlow || 'NO').toUpperCase() === 'YES' ? 'YES' : 'NO';
    const today = new Date().toISOString().slice(0, 10);

    const created = runInTransaction((tx) => {
      const loc = tx.prepare('SELECT * FROM locations WHERE id = ?').get(Number(locationId));
      const resolvedBranchId = branchId ? Number(branchId) : (loc?.branch_id || tx.prepare('SELECT id FROM branches LIMIT 1').get()?.id);
      if (!resolvedBranchId) throw new Error('No branch configured');

      const cleanCode = String(groupCode || '').trim().toUpperCase();
      const taken = cleanCode && tx.prepare('SELECT 1 FROM groups_master WHERE group_code = ?').get(cleanCode);
      const code = (cleanCode && !taken)
        ? cleanCode
        : generatePrefixedCode(tx, 'group', 'groups_master', 'group_code');
      const countVal = Math.max(Number(membersCount || 0), Array.isArray(memberIds) ? memberIds.length : 0);
      const ins = tx.prepare(`
        INSERT INTO groups_master
          (group_code, group_name, members_count, branch_id, location_id, leader_customer_id, staff_id,
           collection_type, collection_day, meeting_place, grt_stage, grt_special_flow, grt_remarks, grt_updated_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        code, groupName.trim(), countVal, resolvedBranchId, Number(locationId),
        leaderCustomerId || null, staffId ? Number(staffId) : null,
        collectionType, collectionDay, meetingPlace.trim(),
        validStage, validSpecial, String(grtRemarks || '').trim(), today, status
      );

      const groupId = ins.lastInsertRowid;
      const insMem = tx.prepare(
        'INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role) VALUES (?, ?, ?)'
      );
      if (leaderCustomerId) insMem.run(groupId, Number(leaderCustomerId), 'LEADER');
      for (const cid of memberIds) {
        insMem.run(groupId, Number(cid), Number(cid) === Number(leaderCustomerId) ? 'LEADER' : 'MEMBER');
      }
      return groupId;
    });

    res.status(201).json(db.prepare('SELECT * FROM groups_master WHERE id = ?').get(created));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/master/groups/:id', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  try {
    const {
      groupName, membersCount = 0, branchId, locationId, leaderCustomerId = null, staffId = null,
      collectionType, collectionDay, meetingPlace, status, memberIds,
      grtStage, grtSpecialFlow, grtRemarks
    } = req.body || {};

    runInTransaction((tx) => {
      const existing = tx.prepare('SELECT * FROM groups_master WHERE id = ?').get(req.params.id);
      if (!existing) throw new Error('Group not found');
      const loc = tx.prepare('SELECT * FROM locations WHERE id = ?').get(Number(locationId));
      const resolvedBranchId = branchId ? Number(branchId) : (loc?.branch_id || tx.prepare('SELECT id FROM branches LIMIT 1').get()?.id);
      const validStage = grtStage && ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'].includes(String(grtStage).toUpperCase())
        ? String(grtStage).toUpperCase()
        : (existing.grt_stage || 'GRT_1');
      const validSpecial = grtSpecialFlow !== undefined
        ? (String(grtSpecialFlow).toUpperCase() === 'YES' ? 'YES' : 'NO')
        : (existing.grt_special_flow || 'NO');
      const today = new Date().toISOString().slice(0, 10);

      tx.prepare(`
        UPDATE groups_master
        SET group_name = ?, members_count = ?, branch_id = ?, location_id = ?, leader_customer_id = ?, staff_id = ?,
            collection_type = ?, collection_day = ?, meeting_place = ?,
            grt_stage = ?, grt_special_flow = ?, grt_remarks = ?, grt_updated_at = ?, status = ?
        WHERE id = ?
      `).run(
        groupName, Number(membersCount || 0), resolvedBranchId, Number(locationId),
        leaderCustomerId || null, staffId ? Number(staffId) : null,
        collectionType, collectionDay, meetingPlace || '',
        validStage, validSpecial, grtRemarks ?? existing.grt_remarks ?? '', today, status, req.params.id
      );

      if (Array.isArray(memberIds)) {
        tx.prepare('DELETE FROM group_members WHERE group_id = ?').run(req.params.id);
        const insMem = tx.prepare(
          'INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role) VALUES (?, ?, ?)'
        );
        if (leaderCustomerId) insMem.run(req.params.id, Number(leaderCustomerId), 'LEADER');
        for (const cid of memberIds) {
          insMem.run(req.params.id, Number(cid), Number(cid) === Number(leaderCustomerId) ? 'LEADER' : 'MEMBER');
        }
      }
    });

    res.json(db.prepare('SELECT * FROM groups_master WHERE id = ?').get(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/master/groups/:id/staff', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  try {
    const groupId = Number(req.params.id);
    const staffId = req.body?.staffId ? Number(req.body.staffId) : null;
    const group = db.prepare('SELECT id FROM groups_master WHERE id = ?').get(groupId);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (staffId !== null) {
      const staff = db.prepare("SELECT id FROM staff WHERE id = ? AND status = 'ACTIVE'").get(staffId);
      if (!staff) return res.status(400).json({ error: 'Select an active employee' });
    }
    db.prepare('UPDATE groups_master SET staff_id = ? WHERE id = ?').run(staffId, groupId);
    const updated = db.prepare(`
      SELECT g.*, st.full_name AS staff_name, st.employee_code AS staff_code
      FROM groups_master g LEFT JOIN staff st ON st.id = g.staff_id WHERE g.id = ?
    `).get(groupId);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/master/groups/:id/grt', requireAuth, (req, res) => {
  try {
    const canMasterEdit = req.user.role_code === 'SUPER_ADMIN' || req.permissions?.master?.edit;
    const canEntryEdit = req.permissions?.entry?.create || req.permissions?.entry?.edit;
    if (!canMasterEdit && !canEntryEdit) {
      return res.status(403).json({ error: 'Insufficient permission to update GRT status' });
    }
    const {
      grtStage = 'GRT_1',
      grtSpecialFlow = 'NO',
      grtRemarks = '',
      gpsLat = null,
      gpsLng = null,
      gpsCapturedAt = ''
    } = req.body || {};
    const validStage = ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'].includes(String(grtStage || '').toUpperCase())
      ? String(grtStage).toUpperCase()
      : 'GRT_1';
    const validSpecial = String(grtSpecialFlow || 'NO').toUpperCase() === 'YES' ? 'YES' : 'NO';
    const today = new Date().toISOString().slice(0, 10);

    const existing = db.prepare('SELECT id, group_code, group_name, branch_id FROM groups_master WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Group not found' });

    db.prepare(`
      UPDATE groups_master
      SET grt_stage = ?, grt_special_flow = ?, grt_remarks = ?, grt_updated_at = ?,
          grt_gps_lat = COALESCE(?, grt_gps_lat),
          grt_gps_lng = COALESCE(?, grt_gps_lng),
          grt_checked_at = CASE WHEN ? != '' THEN ? ELSE grt_checked_at END
      WHERE id = ?
    `).run(
      validStage, validSpecial, String(grtRemarks || '').trim(), today,
      gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
      gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
      String(gpsCapturedAt || ''), String(gpsCapturedAt || ''),
      req.params.id
    );

    logAudit(db, {
      actorId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role_code,
      branchId: existing.branch_id,
      moduleKey: 'master',
      actionType: 'UPDATE',
      entityType: 'GROUP_GRT',
      entityId: existing.group_code,
      summary: `Updated GRT stage to ${validStage} (Special Flow: ${validSpecial}) for ${existing.group_name}`,
      details: { grtStage: validStage, grtSpecialFlow: validSpecial, gpsLat, gpsLng }
    });

    const updated = db.prepare(`
      SELECT g.*, b.branch_name, l.location_name, c.full_name AS leader_name,
             st.full_name AS staff_name, st.employee_code AS staff_code,
             (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id AND gm.status = 'ACTIVE') AS active_member_count
      FROM groups_master g
      JOIN branches b ON b.id = g.branch_id
      JOIN locations l ON l.id = g.location_id
      LEFT JOIN customers c ON c.id = g.leader_customer_id
      LEFT JOIN staff st ON st.id = g.staff_id
      WHERE g.id = ?
    `).get(req.params.id);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/master/groups/:id', requireAuth, requirePerm('master', 'delete'), (req, res) => {
  try {
    db.prepare('DELETE FROM groups_master WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Group is linked to active loans and cannot be deleted' });
  }
});

router.post('/master/groups/:id/members', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  const { customerId, memberRole = 'MEMBER' } = req.body || {};
  runInTransaction((tx) => {
    const grp = tx.prepare('SELECT id, branch_id, group_name FROM groups_master WHERE id = ?').get(req.params.id);
    if (!grp) throw new Error('Group not found');
    tx.prepare(`
      INSERT INTO group_members (group_id, customer_id, member_role, status)
      VALUES (?, ?, ?, 'ACTIVE')
      ON CONFLICT(group_id, customer_id) DO UPDATE SET status = 'ACTIVE', member_role = excluded.member_role
    `).run(req.params.id, Number(customerId), memberRole);
    tx.prepare("UPDATE customers SET group_id = ?, loan_type = 'GROUP' WHERE id = ?").run(grp.id, Number(customerId));
    const cnt = tx.prepare("SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ? AND status = 'ACTIVE'").get(grp.id).cnt;
    tx.prepare('UPDATE groups_master SET members_count = ? WHERE id = ?').run(cnt, grp.id);
  });
  res.json({ ok: true });
});

router.delete('/master/groups/:id/members/:customerId', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  runInTransaction((tx) => {
    tx.prepare('DELETE FROM group_members WHERE group_id = ? AND customer_id = ?').run(req.params.id, req.params.customerId);
    tx.prepare('UPDATE customers SET group_id = NULL WHERE id = ? AND group_id = ?').run(req.params.customerId, req.params.id);
    const cnt = tx.prepare("SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ? AND status = 'ACTIVE'").get(req.params.id).cnt;
    tx.prepare('UPDATE groups_master SET members_count = ? WHERE id = ?').run(cnt, req.params.id);
  });
  res.json({ ok: true });
});

// Group Center Meeting Attendance & Member Savings Passbook
router.get('/master/groups/:id/meetings', requireAuth, (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const rows = db.prepare(`
    SELECT gm.customer_id, gm.member_role, c.customer_code, c.full_name, c.mobile,
           COALESCE(gma.attendance_status, 'UNMARKED') AS attendance_status,
           COALESCE(gma.remarks, '') AS remarks
    FROM group_members gm
    JOIN customers c ON c.id = gm.customer_id
    LEFT JOIN group_meeting_attendance gma
      ON gma.group_id = gm.group_id AND gma.customer_id = gm.customer_id AND gma.meeting_date = ?
    WHERE gm.group_id = ? AND gm.status = 'ACTIVE'
    ORDER BY CASE gm.member_role WHEN 'LEADER' THEN 1 ELSE 2 END, c.full_name ASC
  `).all(date, req.params.id);
  const recentDates = db.prepare(`
    SELECT meeting_date,
           COUNT(*) AS marked_count,
           SUM(CASE WHEN attendance_status = 'PRESENT' THEN 1 ELSE 0 END) AS present_count
    FROM group_meeting_attendance
    WHERE group_id = ?
    GROUP BY meeting_date
    ORDER BY meeting_date DESC
    LIMIT 10
  `).all(req.params.id);
  res.json({ date, rows, recentDates });
});

router.post('/master/groups/:id/meetings', requireAuth, (req, res) => {
  try {
    const { meetingDate, entries = [] } = req.body || {};
    const mDate = meetingDate || new Date().toISOString().slice(0, 10);
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'At least one member attendance row is required' });
    }
    runInTransaction((tx) => {
      const ins = tx.prepare(`
        INSERT INTO group_meeting_attendance (group_id, customer_id, meeting_date, attendance_status, remarks, marked_by)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(group_id, customer_id, meeting_date) DO UPDATE SET
          attendance_status = excluded.attendance_status,
          remarks = excluded.remarks,
          marked_by = excluded.marked_by
      `);
      for (const e of entries) {
        const st = ['PRESENT', 'ABSENT', 'EXCUSED'].includes(String(e.attendanceStatus || '').toUpperCase())
          ? String(e.attendanceStatus).toUpperCase()
          : 'PRESENT';
        ins.run(Number(req.params.id), Number(e.customerId), mDate, st, String(e.remarks || ''), req.user.id);
      }
    });
    res.json({ ok: true, meetingDate: mDate });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/master/groups/:id/savings', requireAuth, (req, res) => {
  const balances = db.prepare(`
    SELECT gm.customer_id, c.customer_code, c.full_name, c.mobile,
           COALESCE(SUM(CASE WHEN msl.entry_type = 'DEPOSIT' THEN msl.amount ELSE -msl.amount END), 0) AS savings_balance,
           MAX(msl.entry_date) AS last_entry_date
    FROM group_members gm
    JOIN customers c ON c.id = gm.customer_id
    LEFT JOIN member_savings_ledger msl ON msl.group_id = gm.group_id AND msl.customer_id = gm.customer_id
    WHERE gm.group_id = ? AND gm.status = 'ACTIVE'
    GROUP BY gm.customer_id
    ORDER BY c.full_name ASC
  `).all(req.params.id);

  const ledger = db.prepare(`
    SELECT msl.*, c.customer_code, c.full_name, s.full_name AS staff_name
    FROM member_savings_ledger msl
    JOIN customers c ON c.id = msl.customer_id
    LEFT JOIN staff s ON s.id = msl.created_by
    WHERE msl.group_id = ?
    ORDER BY msl.id DESC
    LIMIT 50
  `).all(req.params.id);

  res.json({ balances, ledger });
});

router.post('/master/groups/:id/savings', requireAuth, (req, res) => {
  try {
    const { customerId, entryType = 'DEPOSIT', amount, entryDate, remarks = '' } = req.body || {};
    const amt = round2(amount);
    if (!customerId || amt <= 0) {
      return res.status(400).json({ error: 'Member and positive savings amount are required' });
    }
    const normType = String(entryType || 'DEPOSIT').toUpperCase() === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT';
    const eDate = entryDate || new Date().toISOString().slice(0, 10);

    const created = runInTransaction((tx) => {
      const grp = tx.prepare('SELECT id, branch_id FROM groups_master WHERE id = ?').get(req.params.id);
      if (!grp) throw new Error('Group not found');
      const balRow = tx.prepare(`
        SELECT COALESCE(SUM(CASE WHEN entry_type = 'DEPOSIT' THEN amount ELSE -amount END), 0) AS bal
        FROM member_savings_ledger WHERE group_id = ? AND customer_id = ?
      `).get(grp.id, Number(customerId));
      const prevBal = round2(balRow?.bal || 0);
      if (normType === 'WITHDRAWAL' && amt > prevBal) {
        throw new Error(`Withdrawal amount exceeds available savings balance (${prevBal})`);
      }
      const nextBal = normType === 'DEPOSIT' ? round2(prevBal + amt) : round2(prevBal - amt);
      const ins = tx.prepare(`
        INSERT INTO member_savings_ledger (group_id, customer_id, branch_id, entry_date, entry_type, amount, balance_after, remarks, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(grp.id, Number(customerId), grp.branch_id, eDate, normType, amt, nextBal, String(remarks || ''), req.user.id);
      return tx.prepare('SELECT * FROM member_savings_ledger WHERE id = ?').get(ins.lastInsertRowid);
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// SURVEY ENTRY (Staff & Location-wise Funnel: Visited -> Confirmed -> Group)
// ============================================================================
router.get('/surveys', requireAuth, (req, res) => {
  const { branchId = '', locationId = '', staffId = '', status = '', q = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'cs.branch_id',
    ownerCols: ['cs.staff_id', 'cs.created_by'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT cs.*, b.branch_name, l.location_name, l.location_code,
           st.full_name AS staff_name, st.employee_code AS staff_code,
           g.group_code, g.group_name, g.grt_stage, g.grt_special_flow,
           cust.customer_code
    FROM customer_surveys cs
    LEFT JOIN branches b ON b.id = cs.branch_id
    LEFT JOIN locations l ON l.id = cs.location_id
    LEFT JOIN staff st ON st.id = cs.staff_id
    LEFT JOIN groups_master g ON g.id = cs.converted_group_id
    LEFT JOIN customers cust ON cust.id = cs.converted_customer_id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (locationId) { sql += ' AND cs.location_id = ?'; params.push(Number(locationId)); }
  if (staffId) { sql += ' AND cs.staff_id = ?'; params.push(Number(staffId)); }
  if (status) { sql += ' AND cs.status = ?'; params.push(String(status).toUpperCase()); }
  if (q) {
    sql += ' AND (cs.survey_code LIKE ? OR cs.customer_name LIKE ? OR cs.mobile LIKE ? OR l.location_name LIKE ? OR st.full_name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY cs.id DESC';
  const rows = db.prepare(sql).all(...params);

  let sumSql = `
    SELECT COALESCE(cs.staff_id, 0) AS staff_id,
           COALESCE(st.full_name, 'Unassigned') AS staff_name,
           COALESCE(st.employee_code, '') AS staff_code,
           COALESCE(cs.location_id, 0) AS location_id,
           COALESCE(l.location_name, 'Unassigned') AS location_name,
           b.branch_name,
           COUNT(*) AS total_visited,
           SUM(CASE WHEN cs.status = 'VISITED' THEN 1 ELSE 0 END) AS pending_confirm_count,
           SUM(CASE WHEN cs.status IN ('CONFIRMED', 'CONVERTED') THEN 1 ELSE 0 END) AS confirmed_total_count,
           SUM(CASE WHEN cs.status = 'CONFIRMED' THEN 1 ELSE 0 END) AS ready_to_convert_count,
           SUM(CASE WHEN cs.status = 'CONVERTED' THEN 1 ELSE 0 END) AS converted_count,
           COALESCE(SUM(cs.proposed_amount), 0) AS total_proposed_amount
    FROM customer_surveys cs
    LEFT JOIN staff st ON st.id = cs.staff_id
    LEFT JOIN locations l ON l.id = cs.location_id
    LEFT JOIN branches b ON b.id = cs.branch_id
    WHERE 1=1 ${scope.sql}
  `;
  const sumParams = [...scope.params];
  if (locationId) { sumSql += ' AND cs.location_id = ?'; sumParams.push(Number(locationId)); }
  if (staffId) { sumSql += ' AND cs.staff_id = ?'; sumParams.push(Number(staffId)); }
  sumSql += ' GROUP BY cs.staff_id, cs.location_id ORDER BY total_visited DESC, staff_name ASC';
  const staffLocationSummary = db.prepare(sumSql).all(...sumParams);

  const totals = {
    visited: rows.length,
    onlyVisited: rows.filter((r) => r.status === 'VISITED').length,
    confirmed: rows.filter((r) => r.status === 'CONFIRMED' || r.status === 'CONVERTED').length,
    readyForGroup: rows.filter((r) => r.status === 'CONFIRMED').length,
    converted: rows.filter((r) => r.status === 'CONVERTED').length
  };

  res.json({ rows, staffLocationSummary, totals });
});

router.get('/surveys/next-id', requireAuth, (_req, res) => {
  res.json({ surveyCode: generatePrefixedCode(db, 'survey', 'customer_surveys', 'survey_code') });
});

router.post('/surveys', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      surveyCode: clientSurveyCode = '',
      customerName, mobile, address = '', dob = '', gender = 'FEMALE', occupation = '', aadhaarNo = '',
      branchId, locationId, staffId, surveyDate, monthlyIncome = 0, proposedAmount = 0,
      loanPurpose = '', status = 'VISITED', remarks = '',
      gpsLat = null, gpsLng = null, gpsCapturedAt = ''
    } = req.body || {};

    if (!customerName || !mobile) {
      return res.status(400).json({ error: 'Customer name and mobile number are required' });
    }
    assertValidKycFields({
      mobile,
      mobileRequired: true,
      aadhaar: aadhaarNo,
      aadhaarRequired: false,
      label: 'Survey prospect'
    });

    const validStatus = ['VISITED', 'CONFIRMED'].includes(String(status || '').toUpperCase())
      ? String(status).toUpperCase()
      : 'VISITED';
    const sDate = surveyDate || new Date().toISOString().slice(0, 10);

    const createdId = runInTransaction((tx) => {
      const loc = locationId ? tx.prepare('SELECT * FROM locations WHERE id = ?').get(Number(locationId)) : null;
      const resolvedBranchId = branchId ? Number(branchId) : (loc?.branch_id || tx.prepare('SELECT id FROM branches LIMIT 1').get()?.id || null);
      const cleanClientSurvey = String(clientSurveyCode || '').trim().toUpperCase();
      const taken = cleanClientSurvey && tx.prepare('SELECT 1 FROM customer_surveys WHERE survey_code = ?').get(cleanClientSurvey);
      const surveyCode = (cleanClientSurvey && !taken)
        ? cleanClientSurvey
        : generatePrefixedCode(tx, 'survey', 'customer_surveys', 'survey_code');

      const ins = tx.prepare(`
        INSERT INTO customer_surveys
          (survey_code, customer_name, mobile, address, dob, gender, occupation, aadhaar_no,
           branch_id, location_id, staff_id, survey_date, monthly_income, proposed_amount, loan_purpose,
           status, confirmed_at, remarks, gps_lat, gps_lng, gps_captured_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        surveyCode, customerName.trim(), mobile.trim(), address.trim(), dob, gender, occupation.trim(), aadhaarNo.trim(),
        resolvedBranchId, locationId ? Number(locationId) : null, staffId ? Number(staffId) : req.user.id,
        sDate, round2(monthlyIncome), round2(proposedAmount), loanPurpose.trim(),
        validStatus, validStatus === 'CONFIRMED' ? sDate : '', remarks.trim(),
        gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
        gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
        String(gpsCapturedAt || ''), req.user.id
      );
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: resolvedBranchId,
        moduleKey: 'entry',
        actionType: 'CREATE',
        entityType: 'SURVEY',
        entityId: surveyCode,
        summary: `Logged field survey ${surveyCode} for ${customerName.trim()}`
      });
      return ins.lastInsertRowid;
    });

    const created = db.prepare(`
      SELECT cs.*, b.branch_name, l.location_name, st.full_name AS staff_name
      FROM customer_surveys cs
      LEFT JOIN branches b ON b.id = cs.branch_id
      LEFT JOIN locations l ON l.id = cs.location_id
      LEFT JOIN staff st ON st.id = cs.staff_id
      WHERE cs.id = ?
    `).get(createdId);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/surveys/:id', requireAuth, requirePerm('entry', 'edit'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Survey record not found' });

    const {
      customerName = existing.customer_name,
      mobile = existing.mobile,
      address = existing.address,
      dob = existing.dob,
      gender = existing.gender,
      occupation = existing.occupation,
      aadhaarNo = existing.aadhaar_no,
      branchId = existing.branch_id,
      locationId = existing.location_id,
      staffId = existing.staff_id,
      surveyDate = existing.survey_date,
      monthlyIncome = existing.monthly_income,
      proposedAmount = existing.proposed_amount,
      loanPurpose = existing.loan_purpose,
      remarks = existing.remarks
    } = req.body || {};

    assertValidKycFields({
      mobile,
      mobileRequired: true,
      aadhaar: aadhaarNo,
      aadhaarRequired: false,
      label: 'Survey prospect'
    });

    db.prepare(`
      UPDATE customer_surveys
      SET customer_name = ?, mobile = ?, address = ?, dob = ?, gender = ?, occupation = ?, aadhaar_no = ?,
          branch_id = ?, location_id = ?, staff_id = ?, survey_date = ?, monthly_income = ?, proposed_amount = ?,
          loan_purpose = ?, remarks = ?
      WHERE id = ?
    `).run(
      customerName.trim(), mobile.trim(), address.trim(), dob, gender, occupation.trim(), aadhaarNo.trim(),
      branchId ? Number(branchId) : null, locationId ? Number(locationId) : null, staffId ? Number(staffId) : null,
      surveyDate, round2(monthlyIncome), round2(proposedAmount), loanPurpose.trim(), remarks.trim(), req.params.id
    );
    res.json(db.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/surveys/:id/status', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const { status = 'CONFIRMED', remarks } = req.body || {};
    const existing = db.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Survey record not found' });
    if (existing.status === 'CONVERTED') {
      return res.status(400).json({ error: 'Already converted to a group' });
    }
    const nextStatus = String(status).toUpperCase() === 'VISITED' ? 'VISITED' : 'CONFIRMED';
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(`
      UPDATE customer_surveys
      SET status = ?, confirmed_at = ?, remarks = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nextStatus === 'CONFIRMED' ? (existing.confirmed_at || today) : '',
      remarks !== undefined ? String(remarks) : existing.remarks,
      req.params.id
    );
    res.json(db.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/surveys/convert-to-group', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      surveyIds = [],
      mode = 'NEW_GROUP',
      groupId = null,
      newGroup = {}
    } = req.body || {};

    if (!Array.isArray(surveyIds) || surveyIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one surveyed/confirmed customer to convert into a group' });
    }

    const result = runInTransaction((tx) => {
      const surveys = surveyIds.map((sid) => tx.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(Number(sid))).filter(Boolean);
      if (surveys.length === 0) throw new Error('No matching survey records found');

      const today = new Date().toISOString().slice(0, 10);
      let targetGroup = null;

      if (mode === 'EXISTING_GROUP' && groupId) {
        targetGroup = tx.prepare('SELECT * FROM groups_master WHERE id = ?').get(Number(groupId));
        if (!targetGroup) throw new Error('Selected target group not found');
      } else {
        const firstSrv = surveys[0];
        const gName = String(newGroup?.groupName || '').trim();
        const locId = Number(newGroup?.locationId || firstSrv.location_id);
        if (!gName || !locId) {
          throw new Error('New Group Name and Location are required');
        }
        const loc = tx.prepare('SELECT * FROM locations WHERE id = ?').get(locId);
        const brId = Number(newGroup?.branchId || firstSrv.branch_id || loc?.branch_id || tx.prepare('SELECT id FROM branches LIMIT 1').get()?.id);
        const stfId = newGroup?.staffId ? Number(newGroup.staffId) : (firstSrv.staff_id || req.user.id);
        const gCode = generatePrefixedCode(tx, 'group', 'groups_master', 'group_code');
        const gStage = ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'].includes(String(newGroup?.grtStage || '').toUpperCase())
          ? String(newGroup.grtStage).toUpperCase()
          : 'GRT_1';
        const gSpecial = String(newGroup?.grtSpecialFlow || 'NO').toUpperCase() === 'YES' ? 'YES' : 'NO';

        const gIns = tx.prepare(`
          INSERT INTO groups_master
            (group_code, group_name, members_count, branch_id, location_id, leader_customer_id, staff_id,
             collection_type, collection_day, meeting_place, grt_stage, grt_special_flow, grt_remarks, grt_updated_at, status)
          VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
        `).run(
          gCode, gName, surveys.length, brId, locId, stfId,
          newGroup?.collectionType || 'WEEKLY',
          newGroup?.collectionDay || 'Wednesday',
          String(newGroup?.meetingPlace || '').trim(),
          gStage, gSpecial, String(newGroup?.grtRemarks || 'Formed from field survey').trim(), today
        );
        targetGroup = tx.prepare('SELECT * FROM groups_master WHERE id = ?').get(gIns.lastInsertRowid);
      }

      const convertedIds = [];
      let leaderCustomerId = targetGroup.leader_customer_id;

      surveys.forEach((srv, idx) => {
        let cust = tx.prepare('SELECT * FROM customers WHERE mobile = ?').get(srv.mobile.trim());
        if (!cust) {
          const cCode = generatePrefixedCode(tx, 'customer', 'customers', 'customer_code');
          const cIns = tx.prepare(`
            INSERT INTO customers
              (customer_code, loan_type, branch_id, location_id, group_id, full_name, mobile, address, dob, gender, occupation,
               aadhaar_no, id_proof_type, id_proof_number, kyc_status, status)
            VALUES (?, 'GROUP', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Aadhaar', ?, 'VERIFIED', 'ACTIVE')
          `).run(
            cCode, srv.branch_id || targetGroup.branch_id, srv.location_id || targetGroup.location_id, targetGroup.id,
            srv.customer_name, srv.mobile.trim(), srv.address || 'Field Survey Address', srv.dob || '', srv.gender || 'FEMALE',
            srv.occupation || '', srv.aadhaar_no || '', srv.aadhaar_no || ''
          );
          cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(cIns.lastInsertRowid);
        } else {
          tx.prepare("UPDATE customers SET loan_type = 'GROUP', group_id = ? WHERE id = ?").run(targetGroup.id, cust.id);
        }

        const role = !leaderCustomerId && idx === 0 ? 'LEADER' : 'MEMBER';
        if (role === 'LEADER') leaderCustomerId = cust.id;

        tx.prepare(`
          INSERT INTO group_members (group_id, customer_id, member_role, status)
          VALUES (?, ?, ?, 'ACTIVE')
          ON CONFLICT(group_id, customer_id) DO UPDATE SET status = 'ACTIVE', member_role = excluded.member_role
        `).run(targetGroup.id, cust.id, role);

        tx.prepare(`
          UPDATE customer_surveys
          SET status = 'CONVERTED',
              confirmed_at = CASE WHEN confirmed_at = '' THEN ? ELSE confirmed_at END,
              converted_group_id = ?,
              converted_customer_id = ?
          WHERE id = ?
        `).run(today, targetGroup.id, cust.id, srv.id);

        convertedIds.push(srv.id);
      });

      const activeMembers = tx.prepare("SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ? AND status = 'ACTIVE'").get(targetGroup.id).cnt;
      tx.prepare('UPDATE groups_master SET members_count = ?, leader_customer_id = COALESCE(leader_customer_id, ?) WHERE id = ?')
        .run(activeMembers, leaderCustomerId || null, targetGroup.id);

      const finalGroup = tx.prepare(`
        SELECT g.*, b.branch_name, l.location_name, st.full_name AS staff_name
        FROM groups_master g
        JOIN branches b ON b.id = g.branch_id
        JOIN locations l ON l.id = g.location_id
        LEFT JOIN staff st ON st.id = g.staff_id
        WHERE g.id = ?
      `).get(targetGroup.id);

      return { group: finalGroup, convertedIds };
    });

    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/surveys/:id', requireAuth, requirePerm('entry', 'delete'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM customer_surveys WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Survey record not found' });
    if (existing.status === 'CONVERTED') {
      return res.status(400).json({ error: 'Converted survey cannot be deleted' });
    }
    db.prepare('DELETE FROM customer_surveys WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Scheme Master + Editable Repayment Schedule
router.get('/master/schemes', requireAuth, (_req, res) => {
  const schemes = db.prepare(`
    SELECT s.*,
           (SELECT COUNT(*) FROM scheme_schedules ss WHERE ss.scheme_id = s.id) AS schedule_rows_count
    FROM schemes s
    ORDER BY s.id DESC
  `).all();
  res.json(schemes);
});

router.get('/master/schemes/next-id', requireAuth, (_req, res) => {
  res.json({ schemeCode: generatePrefixedCode(db, 'scheme', 'schemes', 'scheme_code') });
});

router.get('/master/schemes/:id', requireAuth, (req, res) => {
  const scheme = db.prepare('SELECT * FROM schemes WHERE id = ?').get(req.params.id);
  if (!scheme) return res.status(404).json({ error: 'Scheme not found' });
  const schedules = db.prepare('SELECT * FROM scheme_schedules WHERE scheme_id = ? ORDER BY term_no ASC').all(scheme.id);
  res.json({ ...scheme, schedules });
});

router.post('/master/schemes/calculate', requireAuth, (req, res) => {
  const {
    loanAmount, interestType = 'FLAT', interestMethod = 'POST', interestRate = 0,
    totalTerms = 12, frequency = 'WEEKLY', loanDate, processingFees = 0,
    insuranceFees = 0, extraFees = 0, savingsEnabled = false, savingsAmount = 0
  } = req.body || {};

  if (Number(loanAmount) <= 0 || Number(totalTerms) <= 0) {
    return res.status(400).json({ error: 'Loan amount and total terms must be positive' });
  }

  const result = calculateLoanSchedule({
    principal: Number(loanAmount),
    interestType,
    interestMethod,
    interestRate: Number(interestRate),
    tenure: Number(totalTerms),
    frequency,
    loanDate: loanDate || new Date().toISOString().slice(0, 10),
    processingFees: Number(processingFees || 0),
    insuranceFees: Number(insuranceFees || 0),
    extraFees: Number(extraFees || 0),
    savingsEnabled: Boolean(savingsEnabled),
    savingsAmount: Number(savingsAmount || 0)
  });

  res.json(result);
});

router.post('/master/schemes', requireAuth, requirePerm('master', 'create'), (req, res) => {
  try {
    const {
      schemeCode = '', schemeName, loanType = 'INDIVIDUAL', interestType = 'FLAT', interestMethod = 'POST',
      frequency = 'WEEKLY', loanAmount, interestRate, totalTerms,
      processingFees = 0, insuranceFees = 0, extraFees = 0, savingsEnabled = false, savingsAmount = 0,
      latePenaltyPct = 2.0, preclosureChargePct = 2.0, status = 'ACTIVE', schedules = []
    } = req.body || {};

    if (!schemeName || Number(loanAmount) <= 0 || Number(totalTerms) <= 0) {
      return res.status(400).json({ error: 'Scheme name, loan amount, and total terms are required' });
    }

    const createdId = runInTransaction((tx) => {
      const cleanCode = String(schemeCode || '').trim().toUpperCase();
      const taken = cleanCode && tx.prepare('SELECT 1 FROM schemes WHERE scheme_code = ?').get(cleanCode);
      const code = (cleanCode && !taken)
        ? cleanCode
        : generatePrefixedCode(tx, 'scheme', 'schemes', 'scheme_code');
      const amt = round2(loanAmount);
      const ins = tx.prepare(`
        INSERT INTO schemes
          (scheme_code, scheme_name, loan_type, min_amount, max_amount, loan_amount,
           interest_type, interest_method, interest_rate, tenure, installment_frequency,
           processing_fee_pct, processing_fees, insurance_fees, extra_fees, savings_enabled, savings_amount,
           late_penalty_pct, preclosure_charge_pct, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        code, schemeName.trim(), loanType, round2(amt * 0.2), round2(amt * 5), amt,
        interestType, interestMethod, Number(interestRate || 0), Number(totalTerms), frequency,
        0, round2(processingFees), round2(insuranceFees), round2(extraFees), savingsEnabled ? 1 : 0,
        savingsEnabled ? round2(savingsAmount) : 0,
        Number(latePenaltyPct || 0), Number(preclosureChargePct || 0), status
      );

      const schemeId = ins.lastInsertRowid;
      tx.prepare('UPDATE schemes SET penalty_amount = ? WHERE id = ?').run(Math.max(0, Number(req.body?.penaltyAmount || 0)), schemeId);
      const rows = Array.isArray(schedules) && schedules.length > 0
        ? recalculateEditedSchedule(schedules, amt)
        : calculateLoanSchedule({
            principal: amt,
            interestType,
            interestMethod,
            interestRate: Number(interestRate || 0),
            tenure: Number(totalTerms),
            frequency,
            processingFees: Number(processingFees || 0),
            insuranceFees: Number(insuranceFees || 0),
            extraFees: Number(extraFees || 0),
            savingsEnabled: Boolean(savingsEnabled),
            savingsAmount: Number(savingsAmount || 0)
          }).schedule;

      const insRow = tx.prepare(`
        INSERT INTO scheme_schedules (scheme_id, term_no, due_date, principal, interest, savings, total_emi, balance)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of rows) {
        insRow.run(schemeId, r.termNo, r.dueDate, r.principal, r.interest, r.savings, r.totalEmi, r.balance);
      }

      return schemeId;
    });

    const scheme = db.prepare('SELECT * FROM schemes WHERE id = ?').get(createdId);
    const savedSchedules = db.prepare('SELECT * FROM scheme_schedules WHERE scheme_id = ? ORDER BY term_no ASC').all(createdId);
    res.status(201).json({ ...scheme, schedules: savedSchedules });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/master/schemes/:id', requireAuth, requirePerm('master', 'edit'), (req, res) => {
  try {
    const {
      schemeName, loanType = 'INDIVIDUAL', interestType = 'FLAT', interestMethod = 'POST',
      frequency = 'WEEKLY', loanAmount, interestRate, totalTerms,
      processingFees = 0, insuranceFees = 0, extraFees = 0, savingsEnabled = false, savingsAmount = 0,
      latePenaltyPct = 2.0, preclosureChargePct = 2.0, status = 'ACTIVE', schedules = []
    } = req.body || {};

    runInTransaction((tx) => {
      const amt = round2(loanAmount);
      tx.prepare(`
        UPDATE schemes
        SET scheme_name = ?, loan_type = ?, min_amount = ?, max_amount = ?, loan_amount = ?,
            interest_type = ?, interest_method = ?, interest_rate = ?, tenure = ?, installment_frequency = ?,
            processing_fees = ?, insurance_fees = ?, extra_fees = ?, savings_enabled = ?, savings_amount = ?,
            late_penalty_pct = ?, preclosure_charge_pct = ?, status = ?
        WHERE id = ?
      `).run(
        schemeName, loanType, round2(amt * 0.2), round2(amt * 5), amt,
        interestType, interestMethod, Number(interestRate || 0), Number(totalTerms), frequency,
        round2(processingFees), round2(insuranceFees), round2(extraFees), savingsEnabled ? 1 : 0,
        savingsEnabled ? round2(savingsAmount) : 0,
        Number(latePenaltyPct || 0), Number(preclosureChargePct || 0), status, req.params.id
      );
      tx.prepare('UPDATE schemes SET penalty_amount = ? WHERE id = ?').run(Math.max(0, Number(req.body?.penaltyAmount || 0)), req.params.id);

      if (Array.isArray(schedules) && schedules.length > 0) {
        tx.prepare('DELETE FROM scheme_schedules WHERE scheme_id = ?').run(req.params.id);
        const rows = recalculateEditedSchedule(schedules, amt);
        const insRow = tx.prepare(`
          INSERT INTO scheme_schedules (scheme_id, term_no, due_date, principal, interest, savings, total_emi, balance)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of rows) {
          insRow.run(req.params.id, r.termNo, r.dueDate, r.principal, r.interest, r.savings, r.totalEmi, r.balance);
        }
      }
    });

    const scheme = db.prepare('SELECT * FROM schemes WHERE id = ?').get(req.params.id);
    const savedSchedules = db.prepare('SELECT * FROM scheme_schedules WHERE scheme_id = ? ORDER BY term_no ASC').all(req.params.id);
    res.json({ ...scheme, schedules: savedSchedules });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/master/schemes/:id', requireAuth, requirePerm('master', 'delete'), (req, res) => {
  try {
    db.prepare('DELETE FROM schemes WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Scheme is already used by existing loans and cannot be deleted' });
  }
});

// ============================================================================
// 3. CUSTOMER MODULE (Auto-Fetch by ID/Mobile + Branch/Location/Group Cascade)
// ============================================================================
router.get('/customers/next-id', requireAuth, (_req, res) => {
  res.json({ customerCode: generatePrefixedCode(db, 'customer', 'customers', 'customer_code') });
});

router.get('/customers/lookup', requireAuth, (req, res) => {
  const { query = '' } = req.query;
  const term = String(query).trim();
  if (!term) return res.json({ found: false, customer: null });

  const scope = buildScopeFilter(req.user, {
    branchCol: 'c.branch_id',
    allowCustomOwnerSql: (u) => ({
      clause: `EXISTS (SELECT 1 FROM loans l_own WHERE l_own.customer_id = c.id AND (l_own.staff_id = ? OR l_own.created_by = ?))
               OR EXISTS (SELECT 1 FROM groups_master g_own WHERE g_own.id = c.group_id AND g_own.staff_id = ?)
               OR NOT EXISTS (SELECT 1 FROM loans l_any WHERE l_any.customer_id = c.id)`,
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });

  const customer = db.prepare(`
    SELECT c.*, b.branch_name, l.location_name,
           COALESCE(g.group_name, (SELECT gm_g.group_name FROM group_members gm JOIN groups_master gm_g ON gm_g.id = gm.group_id WHERE gm.customer_id = c.id LIMIT 1)) AS group_name
    FROM customers c
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN locations l ON l.id = c.location_id
    LEFT JOIN groups_master g ON g.id = c.group_id
    WHERE (UPPER(c.customer_code) = UPPER(?) OR c.mobile = ?) ${scope.sql}
    LIMIT 1
  `).get(term, term, ...scope.params);

  res.json({ found: Boolean(customer), customer: customer || null });
});

router.get('/customers', requireAuth, requirePerm('customer', 'view'), (req, res) => {
  const { q = '', branchId = '', locationId = '', loanType = '', kycStatus = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'c.branch_id',
    requestedBranchId: branchId,
    allowCustomOwnerSql: (u) => ({
      clause: `EXISTS (SELECT 1 FROM loans l_own WHERE l_own.customer_id = c.id AND (l_own.staff_id = ? OR l_own.created_by = ?))
               OR EXISTS (SELECT 1 FROM groups_master g_own WHERE g_own.id = c.group_id AND g_own.staff_id = ?)
               OR NOT EXISTS (SELECT 1 FROM loans l_any WHERE l_any.customer_id = c.id)`,
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  let sql = `
    SELECT c.*, b.branch_name, l.location_name,
           COALESCE(g.group_name, (SELECT gm_g.group_name FROM group_members gm JOIN groups_master gm_g ON gm_g.id = gm.group_id WHERE gm.customer_id = c.id AND gm.status = 'ACTIVE' LIMIT 1)) AS group_name
    FROM customers c
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN locations l ON l.id = c.location_id
    LEFT JOIN groups_master g ON g.id = c.group_id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (locationId) { sql += ' AND c.location_id = ?'; params.push(Number(locationId)); }
  if (loanType) { sql += ' AND c.loan_type = ?'; params.push(loanType); }
  if (kycStatus) { sql += ' AND c.kyc_status = ?'; params.push(kycStatus); }
  if (q) {
    sql += ' AND (c.full_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ? OR c.aadhaar_no LIKE ? OR c.pan_no LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY c.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/customers/bulk-import', requireAuth, requirePerm('customer', 'create'), (req, res) => {
  try {
    const { rows = [], defaultBranchId = null, defaultLocationId = null } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No customer rows provided for bulk import' });
    }
    const branches = db.prepare('SELECT id, branch_code, branch_name FROM branches').all();
    const locations = db.prepare('SELECT id, location_code, location_name, branch_id FROM locations').all();
    const errors = [];
    const createdCustomers = [];

    runInTransaction((tx) => {
      rows.forEach((raw, idx) => {
        const rowNum = Number(raw._rowNum || idx + 2);
        const fullName = String(raw.fullName || raw.full_name || raw['Full Name'] || raw.name || '').trim();
        const mobileRaw = String(raw.mobile || raw.Mobile || raw['Mobile Number'] || '').trim();
        const mobile = cleanMobile(mobileRaw);
        const address = String(raw.address || raw.Address || '').trim();
        const loanTypeRaw = String(raw.loanType || raw.loan_type || raw['Loan Type'] || 'INDIVIDUAL').trim().toUpperCase();
        const loanType = loanTypeRaw === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
        const gender = String(raw.gender || raw.Gender || 'FEMALE').trim().toUpperCase() || 'FEMALE';
        const dob = String(raw.dob || raw.DOB || '').trim();
        const occupation = String(raw.occupation || raw.Occupation || '').trim();
        const aadhaarDigits = cleanAadhaar(raw.aadhaarNo || raw.aadhaar_no || raw.Aadhaar || raw['Aadhaar No'] || '');
        const aadhaarFormatted = aadhaarDigits ? aadhaarDigits.replace(/(\d{4})(?=\d)/g, '$1 ') : '';
        const panNo = String(raw.panNo || raw.pan_no || raw.PAN || raw['PAN No'] || '').trim().toUpperCase();
        const nomineeName = String(raw.nomineeName || raw.nominee_name || raw['Nominee Name'] || '').trim();
        const nomineeRelation = String(raw.nomineeRelation || raw.nominee_relation || raw['Nominee Relation'] || '').trim();
        const nomineeMobile = cleanMobile(raw.nomineeMobile || raw.nominee_mobile || raw['Nominee Mobile'] || '');
        const branchRef = String(raw.branch || raw.branchName || raw.branch_name || raw.branchCode || raw.Branch || '').trim();
        const locationRef = String(raw.location || raw.locationName || raw.location_name || raw.locationCode || raw.Location || '').trim();

        const rowErrs = [];
        if (!fullName) rowErrs.push('Full Name is required');
        if (!mobile || !isValidMobile(mobile, true)) rowErrs.push('Mobile must be 10 digits starting with 6-9');
        if (!address) rowErrs.push('Address is required');
        if (aadhaarDigits && !/^\d{12}$/.test(aadhaarDigits)) rowErrs.push('Aadhaar must be a 12-digit numeric value');
        if (panNo && !isValidPan(panNo, true)) rowErrs.push('PAN must match 10-char format (e.g. ABCDE1234F)');
        if (nomineeMobile && !isValidMobile(nomineeMobile, true)) rowErrs.push('Nominee Mobile must be 10 digits starting with 6-9');

        const matchedBranch = branchRef
          ? branches.find((b) => b.branch_name.toLowerCase() === branchRef.toLowerCase() || b.branch_code.toLowerCase() === branchRef.toLowerCase())
          : branches.find((b) => Number(b.id) === Number(defaultBranchId || req.user.branch_id || branches[0]?.id));
        const matchedLoc = locationRef
          ? locations.find((l) => l.location_name.toLowerCase() === locationRef.toLowerCase() || l.location_code.toLowerCase() === locationRef.toLowerCase())
          : locations.find((l) => Number(l.id) === Number(defaultLocationId || locations[0]?.id));

        if (!matchedBranch) rowErrs.push(`Branch "${branchRef || 'default'}" not found`);
        if (mobile && tx.prepare('SELECT 1 FROM customers WHERE mobile = ?').get(mobile)) {
          rowErrs.push(`Mobile ${mobile} already exists`);
        }

        if (rowErrs.length > 0) {
          errors.push({ rowNumber: rowNum, label: fullName || mobile || `Row ${rowNum}`, errors: rowErrs });
          return;
        }

        const code = generatePrefixedCode(tx, 'customer', 'customers', 'customer_code');
        const ins = tx.prepare(`
          INSERT INTO customers
            (customer_code, loan_type, branch_id, location_id, full_name, mobile, address, dob, gender, occupation,
             aadhaar_no, pan_no, id_proof_type, id_proof_number, kyc_status, kyc_verified_by,
             nominee_name, nominee_relation, nominee_mobile, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Aadhaar', ?, ?, ?, ?, ?, ?, 'ACTIVE')
        `).run(
          code, loanType, matchedBranch.id, matchedLoc?.id || null,
          fullName, mobile, address, dob, ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : 'FEMALE', occupation,
          aadhaarFormatted, panNo, aadhaarFormatted,
          aadhaarFormatted ? 'VERIFIED' : 'PENDING',
          aadhaarFormatted ? req.user.id : null,
          nomineeName, nomineeRelation, nomineeMobile
        );
        createdCustomers.push(tx.prepare('SELECT * FROM customers WHERE id = ?').get(ins.lastInsertRowid));
      });

      if (createdCustomers.length > 0) {
        logAudit(tx, {
          actorId: req.user.id,
          actorName: req.user.full_name,
          actorRole: req.user.role_code,
          branchId: req.user.branch_id,
          moduleKey: 'customer',
          actionType: 'IMPORT',
          entityType: 'CUSTOMER_BULK',
          entityId: `${createdCustomers.length} customers`,
          summary: `Bulk imported ${createdCustomers.length} customer(s) (${errors.length} skipped)`
        });
      }
    });

    res.json({
      importedCount: createdCustomers.length,
      skippedCount: errors.length,
      errors,
      created: createdCustomers
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/customers', requireAuth, requirePerm('customer', 'create'), (req, res) => {
  try {
    const b = req.body || {};
    assertValidCustomerDob(b.dob);
    if (!b.fullName || !b.mobile || !b.address) {
      return res.status(400).json({ error: 'Customer name, mobile number, and address are required' });
    }
    assertValidKycFields({
      mobile: b.mobile,
      mobileRequired: true,
      aadhaar: b.aadhaarNo,
      aadhaarRequired: false,
      pan: b.panNo,
      panRequired: false,
      label: 'Customer'
    });
    if (b.nomineeMobile || b.nomineeIdRef) {
      assertValidKycFields({
        mobile: b.nomineeMobile,
        mobileRequired: false,
        aadhaar: b.nomineeIdRef && /^\d[\d\s]{10,14}$/.test(String(b.nomineeIdRef).trim()) ? b.nomineeIdRef : '',
        aadhaarRequired: false,
        label: 'Nominee'
      });
    }
    if (b.guarantorMobile) {
      assertValidKycFields({
        mobile: b.guarantorMobile,
        mobileRequired: false,
        label: 'Guarantor'
      });
    }

    const createdId = runInTransaction((tx) => {
      const code = (b.customerCode && b.customerCode.trim()) || generatePrefixedCode(tx, 'customer', 'customers', 'customer_code');
      const ins = tx.prepare(`
        INSERT INTO customers
          (customer_code, loan_type, branch_id, location_id, group_id, full_name, mobile, address, dob, gender, occupation,
           aadhaar_no, pan_no, id_proof_type, id_proof_number, photo_data, kyc_doc_data, thumb_data, signature_data, kyc_status,
           nominee_name, nominee_relation, nominee_age, nominee_dob, nominee_mobile, nominee_id_ref, nominee_address, nominee_photo_data, nominee_signature_data,
           guarantor_name, guarantor_relation, guarantor_mobile, guarantor_address, blood_relation, gps_lat, gps_lng, location_address, gps_captured_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        code, b.loanType || 'INDIVIDUAL',
        b.branchId ? Number(b.branchId) : null,
        b.locationId ? Number(b.locationId) : null,
        b.groupId ? Number(b.groupId) : null,
        b.fullName.trim(), b.mobile.trim(), b.address.trim(), b.dob || '', b.gender || 'FEMALE', b.occupation || '',
        b.aadhaarNo || '', (b.panNo || '').toUpperCase(),
        b.idProofType || 'Aadhaar', b.aadhaarNo || b.idProofNumber || '',
        b.photoData || '', b.kycDocData || '', b.thumbData || '', b.signatureData || '', b.kycStatus || 'VERIFIED',
        b.nomineeName || '', b.nomineeRelation || '', b.nomineeAge || '', b.nomineeDob || '',
        b.nomineeMobile || '', b.nomineeIdRef || '', b.nomineeAddress || '', b.nomineePhotoData || '', b.nomineeSignatureData || '',
        b.guarantorName || '', b.guarantorRelation || '', b.guarantorMobile || '', b.guarantorAddress || '', b.bloodRelation || '',
        b.gpsLat !== null && b.gpsLat !== '' && b.gpsLat !== undefined ? Number(b.gpsLat) : null,
        b.gpsLng !== null && b.gpsLng !== '' && b.gpsLng !== undefined ? Number(b.gpsLng) : null,
        b.locationAddress || '', b.gpsCapturedAt || '',
        b.status || 'ACTIVE'
      );

      if (b.groupId && (b.loanType || 'INDIVIDUAL') === 'GROUP') {
        tx.prepare(
          "INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')"
        ).run(Number(b.groupId), ins.lastInsertRowid);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: b.branchId ? Number(b.branchId) : null,
        moduleKey: 'customer',
        actionType: 'CREATE',
        entityType: 'CUSTOMER',
        entityId: code,
        summary: `Created customer ${code} (${b.fullName.trim()})`
      });

      return ins.lastInsertRowid;
    });

    res.status(201).json(db.prepare('SELECT * FROM customers WHERE id = ?').get(createdId));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/customers/:id', requireAuth, requirePerm('customer', 'edit'), (req, res) => {
  try {
    const b = req.body || {};
    assertValidCustomerDob(b.dob);
    assertValidKycFields({
      mobile: b.mobile,
      mobileRequired: true,
      aadhaar: b.aadhaarNo,
      aadhaarRequired: false,
      pan: b.panNo,
      panRequired: false,
      label: 'Customer'
    });
    if (b.nomineeMobile || b.nomineeIdRef) {
      assertValidKycFields({
        mobile: b.nomineeMobile,
        mobileRequired: false,
        aadhaar: b.nomineeIdRef && /^\d[\d\s]{10,14}$/.test(String(b.nomineeIdRef).trim()) ? b.nomineeIdRef : '',
        aadhaarRequired: false,
        label: 'Nominee'
      });
    }
    if (b.guarantorMobile) {
      assertValidKycFields({
        mobile: b.guarantorMobile,
        mobileRequired: false,
        label: 'Guarantor'
      });
    }

    runInTransaction((tx) => {
      const existing = tx.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
      if (!existing) throw new Error('Customer not found');
      tx.prepare(`
        UPDATE customers
        SET loan_type = ?, branch_id = ?, location_id = ?, group_id = ?, full_name = ?, mobile = ?, address = ?,
            dob = ?, gender = ?, occupation = ?, aadhaar_no = ?, pan_no = ?,
            id_proof_type = ?, id_proof_number = ?, photo_data = ?, kyc_doc_data = ?, thumb_data = ?, signature_data = ?, kyc_status = ?,
            nominee_name = ?, nominee_relation = ?, nominee_age = ?, nominee_dob = ?, nominee_mobile = ?, nominee_id_ref = ?, nominee_address = ?, nominee_photo_data = ?, nominee_signature_data = ?,
            guarantor_name = ?, guarantor_relation = ?, guarantor_mobile = ?, guarantor_address = ?, blood_relation = ?,
            gps_lat = ?, gps_lng = ?, location_address = ?, gps_captured_at = ?, status = ?
        WHERE id = ?
      `).run(
        b.loanType || 'INDIVIDUAL',
        b.branchId ? Number(b.branchId) : null,
        b.locationId ? Number(b.locationId) : null,
        b.groupId ? Number(b.groupId) : null,
        b.fullName, b.mobile, b.address,
        b.dob || '', b.gender || 'FEMALE', b.occupation || '', b.aadhaarNo || '', (b.panNo || '').toUpperCase(),
        b.idProofType || 'Aadhaar', b.aadhaarNo || b.idProofNumber || '',
        b.photoData ?? existing.photo_data ?? '', b.kycDocData ?? existing.kyc_doc_data ?? '',
        b.thumbData ?? existing.thumb_data ?? '', b.signatureData ?? existing.signature_data ?? '',
        b.kycStatus || 'VERIFIED',
        b.nomineeName || '', b.nomineeRelation || '', b.nomineeAge || '', b.nomineeDob || '', b.nomineeMobile || '', b.nomineeIdRef || '', b.nomineeAddress || '',
        b.nomineePhotoData ?? existing.nominee_photo_data ?? '', b.nomineeSignatureData ?? existing.nominee_signature_data ?? '',
        b.guarantorName || '', b.guarantorRelation || '', b.guarantorMobile || '', b.guarantorAddress || '', b.bloodRelation ?? existing.blood_relation ?? '',
        b.gpsLat !== null && b.gpsLat !== '' && b.gpsLat !== undefined ? Number(b.gpsLat) : (existing.gps_lat ?? null),
        b.gpsLng !== null && b.gpsLng !== '' && b.gpsLng !== undefined ? Number(b.gpsLng) : (existing.gps_lng ?? null),
        b.locationAddress ?? existing.location_address ?? '', b.gpsCapturedAt ?? existing.gps_captured_at ?? '',
        b.status || 'ACTIVE', req.params.id
      );

      if (b.groupId && b.loanType === 'GROUP') {
        tx.prepare(
          "INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')"
        ).run(Number(b.groupId), Number(req.params.id));
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: b.branchId ? Number(b.branchId) : existing.branch_id,
        moduleKey: 'customer',
        actionType: 'EDIT',
        entityType: 'CUSTOMER',
        entityId: existing.customer_code,
        summary: `Updated KYC/profile for ${existing.customer_code} (${b.fullName})`
      });
    });
    res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/customers/:id', requireAuth, requirePerm('customer', 'delete'), (req, res) => {
  try {
    const cust = db.prepare('SELECT customer_code, full_name, branch_id FROM customers WHERE id = ?').get(req.params.id);
    db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id);
    if (cust) {
      logAudit(db, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: cust.branch_id,
        moduleKey: 'customer',
        actionType: 'DELETE',
        entityType: 'CUSTOMER',
        entityId: cust.customer_code,
        summary: `Deleted customer ${cust.customer_code} (${cust.full_name})`
      });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Customer has linked loans or receipts and cannot be deleted' });
  }
});

router.get('/customers/:id/history', requireAuth, (req, res) => {
  const scope = buildScopeFilter(req.user, {
    branchCol: 'c.branch_id',
    allowCustomOwnerSql: (u) => ({
      clause: `EXISTS (SELECT 1 FROM loans l_own WHERE l_own.customer_id = c.id AND (l_own.staff_id = ? OR l_own.created_by = ?))
               OR EXISTS (SELECT 1 FROM groups_master g_own WHERE g_own.id = c.group_id AND g_own.staff_id = ?)
               OR NOT EXISTS (SELECT 1 FROM loans l_any WHERE l_any.customer_id = c.id)`,
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  const customer = db.prepare(`
    SELECT c.*, b.branch_name, l.location_name, g.group_name, g.group_code
    FROM customers c
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN locations l ON l.id = c.location_id
    LEFT JOIN groups_master g ON g.id = c.group_id
    WHERE c.id = ? ${scope.sql}
  `).get(req.params.id, ...scope.params);
  if (!customer) return res.status(404).json({ error: 'Customer not found' });

  const loans = db.prepare(`
    SELECT l.*, s.scheme_name, g.group_name
    FROM loans l
    LEFT JOIN schemes s ON s.id = l.scheme_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    WHERE l.customer_id = ?
    ORDER BY l.id DESC
  `).all(req.params.id).map((loan) => {
    const overdueRows = db.prepare(`
      SELECT * FROM loan_installments
      WHERE loan_id = ? AND due_date < ?
    `).all(loan.id, new Date().toISOString().slice(0, 10));
    return { ...loan, penalty_due: overdueRows.reduce((sum, row) => {
      const paidOnTime = String(row.status || '').toUpperCase() === 'PAID' && row.paid_date && row.paid_date <= row.due_date;
      return sum + (paidOnTime ? 0 : Math.max(0, Number(loan.penalty_amount || 0) - Number(row.paid_penalty || 0)));
    }, 0) };
  });

  const receipts = db.prepare(`
    SELECT col.*, l.loan_no
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    WHERE col.customer_id = ?
    ORDER BY col.id DESC
  `).all(req.params.id);

  res.json({ customer, loans, receipts });
});

// ============================================================================
// 4. STAFF & ROLE MODULE
// ============================================================================
router.get('/roles', requireAuth, (_req, res) => {
  const roles = db.prepare(`
    SELECT id, role_code, role_name, description, is_system, created_at,
           COALESCE(NULLIF(data_scope, ''),
             CASE role_code WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES' WHEN 'COLLECTION_AGENT' THEN 'OWN' ELSE 'BRANCH' END
           ) AS data_scope
    FROM roles ORDER BY id ASC
  `).all();
  const perms = db.prepare('SELECT * FROM role_permissions').all();
  res.json({ roles, permissions: perms });
});

router.put('/roles/:roleId/scope', requireAuth, requirePerm('staff_role', 'edit'), (req, res) => {
  try {
    const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(req.params.roleId);
    if (!role) return res.status(404).json({ error: 'Role not found' });
    const rawScope = String(req.body?.dataScope || '').toUpperCase();
    if (!['OWN', 'BRANCH', 'ALL_BRANCHES'].includes(rawScope)) {
      return res.status(400).json({ error: 'dataScope must be OWN, BRANCH, or ALL_BRANCHES' });
    }
    if (role.role_code === 'SUPER_ADMIN' && rawScope !== 'ALL_BRANCHES') {
      return res.status(400).json({ error: 'Super Admin role retains ALL_BRANCHES visibility scope' });
    }
    db.prepare('UPDATE roles SET data_scope = ? WHERE id = ?').run(rawScope, role.id);
    logAudit(db, {
      actorId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role_code,
      branchId: req.user.branch_id,
      moduleKey: 'staff_role',
      actionType: 'UPDATE',
      entityType: 'ROLE_SCOPE',
      entityId: role.role_code,
      summary: `Updated role ${role.role_name} data visibility scope to ${rawScope}`
    });
    res.json({ ok: true, dataScope: rawScope });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/roles/:roleId/permissions', requireAuth, requirePerm('staff_role', 'edit'), (req, res) => {
  const { permissions = [], dataScope } = req.body || {};
  runInTransaction((tx) => {
    if (dataScope && ['OWN', 'BRANCH', 'ALL_BRANCHES'].includes(String(dataScope).toUpperCase())) {
      const role = tx.prepare('SELECT role_code FROM roles WHERE id = ?').get(req.params.roleId);
      const nextScope = role?.role_code === 'SUPER_ADMIN' ? 'ALL_BRANCHES' : String(dataScope).toUpperCase();
      tx.prepare('UPDATE roles SET data_scope = ? WHERE id = ?').run(nextScope, req.params.roleId);
    }
    const upd = tx.prepare(`
      INSERT INTO role_permissions (role_id, module_key, can_create, can_view, can_edit, can_delete)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(role_id, module_key) DO UPDATE SET
        can_create = excluded.can_create,
        can_view = excluded.can_view,
        can_edit = excluded.can_edit,
        can_delete = excluded.can_delete
    `);
    for (const p of permissions) {
      upd.run(req.params.roleId, p.moduleKey, p.create ? 1 : 0, p.view ? 1 : 0, p.edit ? 1 : 0, p.delete ? 1 : 0);
    }
  });
  res.json({ ok: true });
});

router.get('/staff/options', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT s.id, s.employee_code, s.full_name, s.branch_id, r.role_code, r.role_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    WHERE s.status = 'ACTIVE' ${scope.sql}
    ORDER BY s.full_name ASC
  `;
  res.json(db.prepare(sql).all(...scope.params));
});

router.get('/staff', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: req.query.branchId || ''
  });
  const rows = db.prepare(`
    SELECT s.id, s.employee_code, s.username, s.full_name, s.mobile, s.email, s.branch_id, s.role_id,
           s.login_time_from, s.login_time_to, s.status, s.joined_date,
           COALESCE(NULLIF(s.data_scope, ''), '') AS staff_data_scope,
           COALESCE(NULLIF(s.data_scope, ''), NULLIF(r.data_scope, ''),
             CASE r.role_code WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES' WHEN 'COLLECTION_AGENT' THEN 'OWN' ELSE 'BRANCH' END
           ) AS data_scope,
           r.role_code, r.role_name, b.branch_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE 1=1 ${scope.sql}
    ORDER BY s.id DESC
  `).all(...scope.params);
  res.json(rows);
});

router.get('/staff/next-id', requireAuth, (_req, res) => {
  res.json({ staffId: generatePrefixedCode(db, 'staff', 'staff', 'employee_code') });
});

router.get('/staff/lookup', requireAuth, (req, res) => {
  const q = String(req.query.staffId || '').trim();
  if (!q) return res.json({ found: false });
  const staffRow = db.prepare(`
    SELECT s.id, s.employee_code, s.username, s.full_name, s.mobile, s.email, s.branch_id, s.role_id,
           s.login_time_from, s.login_time_to, s.status, s.joined_date,
           COALESCE(NULLIF(s.data_scope, ''), '') AS staff_data_scope,
           COALESCE(NULLIF(s.data_scope, ''), NULLIF(r.data_scope, ''),
             CASE r.role_code WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES' WHEN 'COLLECTION_AGENT' THEN 'OWN' ELSE 'BRANCH' END
           ) AS data_scope,
           r.role_code, r.role_name, b.branch_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE UPPER(s.employee_code) = UPPER(?) OR LOWER(s.username) = LOWER(?) OR s.mobile = ?
  `).get(q, q, q);
  if (!staffRow) return res.json({ found: false });
  const screenPermissions = db.prepare(`
    SELECT screen_key, has_access, can_create, can_view, can_edit, can_delete
    FROM staff_screen_permissions
    WHERE staff_id = ?
  `).all(staffRow.id);
  res.json({ found: true, staff: staffRow, screenPermissions });
});

router.get('/staff/collections', requireAuth, (req, res) => {
  const { from = '', to = '', branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT s.id, s.employee_code, s.full_name, r.role_name, b.branch_name,
           COUNT(c.id) AS receipt_count,
           COALESCE(SUM(c.paid_amount), 0) AS total_collected,
           COALESCE(SUM(CASE WHEN c.payment_mode = 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS cash_collected,
           COALESCE(SUM(CASE WHEN c.payment_mode != 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS digital_collected
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    LEFT JOIN collections c ON c.collected_by = s.id ${from && to ? 'AND c.collection_date BETWEEN ? AND ?' : ''}
    WHERE 1=1 ${scope.sql}
  `;
  const params = [];
  if (from && to) params.push(from, to);
  params.push(...scope.params);
  sql += ' GROUP BY s.id ORDER BY total_collected DESC';
  res.json(db.prepare(sql).all(...params));
});

router.get('/staff/efficiency', requireAuth, (req, res) => {
  const month = String(req.query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT s.id AS staff_id, s.employee_code, s.full_name, s.branch_id, r.role_name, b.branch_name,
           (SELECT COUNT(*) FROM loans l WHERE l.staff_id = s.id AND l.loan_status = 'ACTIVE') AS active_loans,
           (SELECT COALESCE(SUM(li.total_due), 0)
            FROM loan_installments li
            JOIN loans l ON l.id = li.loan_id
            WHERE l.staff_id = s.id AND substr(li.due_date, 1, 7) = ?) AS month_demand,
           (SELECT COALESCE(SUM(li.paid_amount), 0)
            FROM loan_installments li
            JOIN loans l ON l.id = li.loan_id
            WHERE l.staff_id = s.id AND substr(li.due_date, 1, 7) = ?) AS month_demand_collected,
           (SELECT COALESCE(SUM(c.paid_amount), 0)
            FROM collections c
            WHERE c.collected_by = s.id AND c.approval_status = 'APPROVED' AND substr(c.collection_date, 1, 7) = ?) AS month_cash_collected,
           (SELECT COUNT(*) FROM collections c WHERE c.collected_by = s.id AND c.approval_status = 'APPROVED' AND substr(c.collection_date, 1, 7) = ?) AS month_receipts
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE s.status = 'ACTIVE' ${scope.sql}
  `;
  const params = [month, month, month, month, ...scope.params];
  sql += ' ORDER BY month_cash_collected DESC, s.full_name ASC';
  const rows = db.prepare(sql).all(...params).map((r) => {
    const demand = Number(r.month_demand || 0);
    const collected = Number(r.month_demand_collected || 0);
    const cashCol = Number(r.month_cash_collected || 0);
    const efficiencyPct = demand > 0
      ? round2(Math.min(100, (collected / demand) * 100))
      : (cashCol > 0 ? 100 : 0);
    const suggestedIncentive = efficiencyPct >= 95
      ? round2(cashCol * 0.015)
      : efficiencyPct >= 85
      ? round2(cashCol * 0.01)
      : efficiencyPct >= 70
      ? round2(cashCol * 0.005)
      : 0;
    return {
      ...r,
      month,
      efficiency_pct: efficiencyPct,
      suggested_incentive: suggestedIncentive
    };
  });
  res.json({ month, rows });
});

router.get('/audit-logs', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const { moduleKey = '', actionType = '', q = '', limit = 150 } = req.query;
  let sql = 'SELECT * FROM audit_logs WHERE 1=1';
  const params = [];
  if (moduleKey) { sql += ' AND module_key = ?'; params.push(String(moduleKey)); }
  if (actionType) { sql += ' AND action_type = ?'; params.push(String(actionType).toUpperCase()); }
  if (q) {
    sql += ' AND (actor_name LIKE ? OR summary LIKE ? OR entity_id LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(Math.min(500, Math.max(10, Number(limit || 150))));
  res.json(db.prepare(sql).all(...params));
});

router.get('/staff/:id', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const staffRow = db.prepare(`
    SELECT s.id, s.employee_code, s.username, s.full_name, s.mobile, s.email, s.branch_id, s.role_id,
           s.login_time_from, s.login_time_to, s.status, s.joined_date,
           COALESCE(NULLIF(s.data_scope, ''), '') AS staff_data_scope,
           COALESCE(NULLIF(s.data_scope, ''), NULLIF(r.data_scope, ''),
             CASE r.role_code WHEN 'SUPER_ADMIN' THEN 'ALL_BRANCHES' WHEN 'COLLECTION_AGENT' THEN 'OWN' ELSE 'BRANCH' END
           ) AS data_scope,
           r.role_code, r.role_name, b.branch_name
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE s.id = ?
  `).get(req.params.id);
  if (!staffRow) return res.status(404).json({ error: 'Staff record not found' });
  const screenPermissions = db.prepare(`
    SELECT screen_key, has_access, can_create, can_view, can_edit, can_delete
    FROM staff_screen_permissions
    WHERE staff_id = ?
  `).all(staffRow.id);
  const dashboardPermissions = db.prepare('SELECT widget_key, can_view FROM staff_dashboard_permissions WHERE staff_id = ?').all(staffRow.id);
  res.json({ ...staffRow, screenPermissions, dashboardPermissions });
});

router.post('/staff', requireAuth, requirePerm('staff_role', 'create'), (req, res) => {
  try {
    const {
      employeeCode = '', username = '', fullName, mobile, email = '',
      branchId = null, roleId, password, loginTimeFrom = '00:00', loginTimeTo = '23:59',
      status = 'ACTIVE', dataScope = '', screenPermissions = [], dashboardPermissions = []
    } = req.body || {};

    if (!fullName || !mobile || !roleId || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Staff Name, Mobile, Role, and Password (min 6 chars) are required' });
    }
    const cleanScope = ['OWN', 'BRANCH', 'ALL_BRANCHES'].includes(String(dataScope || '').toUpperCase())
      ? String(dataScope).toUpperCase()
      : '';

    const created = runInTransaction((tx) => {
      const code = String(employeeCode || '').trim() || generatePrefixedCode(tx, 'staff', 'staff', 'employee_code');
      const uname = String(username || mobile).trim();
      const cleanMobileStr = String(mobile).trim();

      const dup = tx.prepare(`
        SELECT employee_code, username, mobile FROM staff
        WHERE UPPER(employee_code) = UPPER(?) OR LOWER(username) = LOWER(?) OR mobile = ?
      `).get(code, uname, cleanMobileStr);
      if (dup) {
        if (String(dup.employee_code).toUpperCase() === code.toUpperCase()) {
          throw new Error(`Staff ID "${code}" already exists.`);
        }
        if (String(dup.username || '').toLowerCase() === uname.toLowerCase()) {
          throw new Error(`Username "${uname}" is already assigned to another staff member.`);
        }
        throw new Error(`Mobile number "${cleanMobileStr}" is already registered to another staff account.`);
      }

      const ins = tx.prepare(`
        INSERT INTO staff
          (employee_code, username, full_name, mobile, email, branch_id, role_id, password_hash, login_time_from, login_time_to, status, data_scope)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        code, uname, fullName.trim(), cleanMobileStr, email.trim(),
        branchId ? Number(branchId) : null, Number(roleId), hashPassword(password),
        loginTimeFrom || '00:00', loginTimeTo || '23:59', status || 'ACTIVE', cleanScope
      );
      const staffId = ins.lastInsertRowid;

      if (Array.isArray(screenPermissions) && screenPermissions.length > 0) {
        const insPerm = tx.prepare(`
          INSERT INTO staff_screen_permissions (staff_id, screen_key, has_access, can_create, can_view, can_edit, can_delete)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(staff_id, screen_key) DO UPDATE SET
            has_access = excluded.has_access,
            can_create = excluded.can_create,
            can_view = excluded.can_view,
            can_edit = excluded.can_edit,
            can_delete = excluded.can_delete
        `);
        for (const sp of screenPermissions) {
          insPerm.run(
            staffId, sp.screenKey,
            sp.access ? 1 : 0, sp.create ? 1 : 0, sp.view ? 1 : 0, sp.edit ? 1 : 0, sp.delete ? 1 : 0
          );
        }
      }

      if (Array.isArray(dashboardPermissions) && dashboardPermissions.length > 0) {
        const saveDashboardPermission = tx.prepare(`
          INSERT INTO staff_dashboard_permissions (staff_id, widget_key, can_view)
          VALUES (?, ?, ?)
          ON CONFLICT(staff_id, widget_key) DO UPDATE SET can_view = excluded.can_view
        `);
        const validDashboardKeys = new Set(DASHBOARD_WIDGETS.map((item) => item.key));
        for (const permission of dashboardPermissions) {
          if (validDashboardKeys.has(permission.widgetKey)) saveDashboardPermission.run(staffId, permission.widgetKey, permission.canView ? 1 : 0);
        }
      }

      return { id: staffId, employeeCode: code, username: uname };
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/staff/:id', requireAuth, requirePerm('staff_role', 'edit'), (req, res) => {
  try {
    const {
      employeeCode, username = '', fullName, mobile, email = '',
      branchId = null, roleId, password = '', loginTimeFrom = '00:00', loginTimeTo = '23:59',
      status = 'ACTIVE', dataScope, screenPermissions, dashboardPermissions
    } = req.body || {};

    runInTransaction((tx) => {
      const existing = tx.prepare('SELECT * FROM staff WHERE id = ?').get(req.params.id);
      if (!existing) throw new Error('Staff account not found');

      const nextCode = employeeCode ? employeeCode.trim() : existing.employee_code;
      const nextUsername = username ? username.trim() : (existing.username || mobile);
      const nextPassHash = password && String(password).length >= 6
        ? hashPassword(password)
        : existing.password_hash;

      if (password && String(password).length > 0 && String(password).length < 6) {
        throw new Error('New password must be at least 6 characters');
      }

      const nextScope = dataScope !== undefined
        ? (['OWN', 'BRANCH', 'ALL_BRANCHES'].includes(String(dataScope || '').toUpperCase()) ? String(dataScope).toUpperCase() : '')
        : (existing.data_scope || '');

      tx.prepare(`
        UPDATE staff
        SET employee_code = ?, username = ?, full_name = ?, mobile = ?, email = ?,
            branch_id = ?, role_id = ?, password_hash = ?, login_time_from = ?, login_time_to = ?, status = ?, data_scope = ?
        WHERE id = ?
      `).run(
        nextCode, nextUsername, fullName, mobile, email,
        branchId ? Number(branchId) : null, Number(roleId), nextPassHash,
        loginTimeFrom || '00:00', loginTimeTo || '23:59', status || 'ACTIVE', nextScope, req.params.id
      );

      if (Array.isArray(screenPermissions)) {
        tx.prepare('DELETE FROM staff_screen_permissions WHERE staff_id = ?').run(req.params.id);
        const insPerm = tx.prepare(`
          INSERT INTO staff_screen_permissions (staff_id, screen_key, has_access, can_create, can_view, can_edit, can_delete)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const sp of screenPermissions) {
          insPerm.run(
            req.params.id, sp.screenKey,
            sp.access ? 1 : 0, sp.create ? 1 : 0, sp.view ? 1 : 0, sp.edit ? 1 : 0, sp.delete ? 1 : 0
          );
        }
      }

      if (Array.isArray(dashboardPermissions)) {
        tx.prepare('DELETE FROM staff_dashboard_permissions WHERE staff_id = ?').run(req.params.id);
        const insertDashboardPermission = tx.prepare(`
          INSERT INTO staff_dashboard_permissions (staff_id, widget_key, can_view) VALUES (?, ?, ?)
        `);
        const validDashboardKeys = new Set(DASHBOARD_WIDGETS.map((item) => item.key));
        for (const permission of dashboardPermissions) {
          if (validDashboardKeys.has(permission.widgetKey)) insertDashboardPermission.run(req.params.id, permission.widgetKey, permission.canView ? 1 : 0);
        }
      }
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/staff/:id', requireAuth, requirePerm('staff_role', 'delete'), (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) {
    return res.status(400).json({ error: 'Cannot delete the currently signed-in account' });
  }
  try {
    db.prepare('DELETE FROM staff WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Staff record has linked loan or collection entries and cannot be deleted' });
  }
});

router.get('/attendance/current', requireAuth, (req, res) => {
  const today = String(req.query.date || new Date().toISOString().slice(0, 10));
  const row = db.prepare('SELECT * FROM attendance WHERE staff_id = ? AND attendance_date = ?').get(req.user.id, today);
  res.json(row || null);
});

router.post('/staff/location-log', requireAuth, (req, res) => {
  const { staffId, latitude, longitude, timestamp, attendanceDate = '', actionTag = 'Location Ping', locationAddress = '', referenceType = '', referenceId = null } = req.body || {};
  const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(req.user?.role_code || '').toUpperCase());
  const targetId = isSupervisor && staffId ? Number(staffId) : Number(req.user.id);
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({ error: 'Valid GPS latitude and longitude are required.' });
  }
  const staffRow = db.prepare('SELECT id, branch_id FROM staff WHERE id = ? AND status = \'ACTIVE\'').get(targetId);
  if (!staffRow) return res.status(404).json({ error: 'Staff member not found.' });
  const now = timestamp && !Number.isNaN(Date.parse(timestamp)) ? new Date(timestamp) : new Date();
  const loggedAt = now.toISOString();
  const action = String(actionTag || 'Location Ping').trim().slice(0, 40);
  const logDate = /^\d{4}-\d{2}-\d{2}$/.test(String(attendanceDate)) ? String(attendanceDate) : loggedAt.slice(0, 10);
  const activeAttendance = db.prepare('SELECT check_in_time, check_out_time FROM attendance WHERE staff_id = ? AND attendance_date = ?').get(targetId, logDate);
  if (!['Check-In', 'Check-Out'].includes(action) && (!activeAttendance?.check_in_time || activeAttendance?.check_out_time)) {
    return res.status(409).json({ error: 'Location tracking is only accepted during an active attendance session.' });
  }
  const ins = db.prepare(`
    INSERT INTO staff_location_logs
      (staff_id, attendance_date, latitude, longitude, location_address, action_tag, reference_type, reference_id, logged_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(targetId, logDate, lat, lng, String(locationAddress || '').slice(0, 255), action, String(referenceType || '').slice(0, 30), referenceId ? Number(referenceId) : null, loggedAt);
  res.status(201).json({ ok: true, id: ins.lastInsertRowid, loggedAt });
});

router.get('/staff/location-log', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const date = String(req.query.date || new Date().toISOString().slice(0, 10));
  const staffId = req.query.staffId ? Number(req.query.staffId) : null;
  const scope = buildScopeFilter(req.user, { branchCol: 's.branch_id', ownerCols: ['s.id'] });
  let sql = `
    SELECT ll.*, s.employee_code, s.full_name, s.branch_id, b.branch_name
    FROM staff_location_logs ll
    JOIN staff s ON s.id = ll.staff_id
    LEFT JOIN branches b ON b.id = s.branch_id
    WHERE ll.attendance_date = ? ${scope.sql}
  `;
  const params = [date, ...scope.params];
  if (staffId) { sql += ' AND ll.staff_id = ?'; params.push(staffId); }
  sql += ' ORDER BY ll.logged_at ASC, ll.id ASC';
  res.json(db.prepare(sql).all(...params));
});

router.get('/attendance', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT s.id AS staff_id, s.employee_code, s.full_name, s.branch_id, r.role_name, b.branch_name,
           COALESCE(a.attendance_date, ?) AS attendance_date,
           COALESCE(a.status, 'UNMARKED') AS status,
           COALESCE(a.check_in_time, '') AS check_in_time,
           COALESCE(a.check_out_time, '') AS check_out_time,
           COALESCE(a.remarks, '') AS remarks,
           COALESCE(a.selfie_data, '') AS selfie_data,
           a.gps_lat,
           a.gps_lng,
           COALESCE(a.location_label, '') AS location_label,
           COALESCE(a.punch_source, 'WEB') AS punch_source,
           COALESCE(a.punched_at, '') AS punched_at
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    LEFT JOIN attendance a ON a.staff_id = s.id AND a.attendance_date = ?
    WHERE s.status = 'ACTIVE' ${scope.sql}
    ORDER BY s.full_name ASC
  `;
  res.json(db.prepare(sql).all(date, date, ...scope.params));
});

router.post('/attendance', requireAuth, requirePerm('staff_role', 'create'), (req, res) => {
  const {
    staffId, date, status, checkInTime = '09:30', checkOutTime = '', remarks = '',
    selfieData = '', gpsLat = null, gpsLng = null, locationLabel = '', punchSource = 'WEB', punchedAt = ''
  } = req.body || {};
  if (!staffId || !date || !status) {
    return res.status(400).json({ error: 'Staff, date, and attendance status are required' });
  }
  const allowed = ['PRESENT', 'ABSENT', 'HALF_DAY', 'LEAVE'];
  const normStatus = String(status).toUpperCase();
  if (!allowed.includes(normStatus)) {
    return res.status(400).json({ error: 'Invalid attendance status' });
  }
  db.prepare(`
    INSERT INTO attendance
      (staff_id, attendance_date, status, check_in_time, check_out_time, remarks, selfie_data, gps_lat, gps_lng, location_label, punch_source, punched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(staff_id, attendance_date) DO UPDATE SET
      status = excluded.status,
      check_in_time = excluded.check_in_time,
      check_out_time = excluded.check_out_time,
      remarks = excluded.remarks,
      selfie_data = CASE WHEN excluded.selfie_data != '' THEN excluded.selfie_data ELSE attendance.selfie_data END,
      gps_lat = COALESCE(excluded.gps_lat, attendance.gps_lat),
      gps_lng = COALESCE(excluded.gps_lng, attendance.gps_lng),
      location_label = CASE WHEN excluded.location_label != '' THEN excluded.location_label ELSE attendance.location_label END,
      punch_source = CASE WHEN excluded.punch_source != '' THEN excluded.punch_source ELSE attendance.punch_source END,
      punched_at = CASE WHEN excluded.punched_at != '' THEN excluded.punched_at ELSE attendance.punched_at END
  `).run(
    Number(staffId), date, normStatus, checkInTime, checkOutTime, remarks,
    String(selfieData || ''),
    gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
    gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
    String(locationLabel || ''),
    String(punchSource || 'WEB'),
    String(punchedAt || '')
  );
  res.json({ ok: true });
});

router.post('/attendance/selfie-punch', requireAuth, (req, res) => {
  try {
    const {
      staffId,
      punchType = 'IN',
      date = new Date().toISOString().slice(0, 10),
      selfieData = '',
      gpsLat = null,
      gpsLng = null,
      locationLabel = '',
      remarks = '',
      punchSource = 'MOBILE_APP'
    } = req.body || {};

    const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(req.user?.role_code || '').toUpperCase());
    const targetStaffId = (staffId && isSupervisor) ? Number(staffId) : Number(req.user.id);
    const staffRow = db.prepare(`
      SELECT s.id, s.full_name, s.employee_code, s.branch_id, b.branch_name
      FROM staff s
      LEFT JOIN branches b ON b.id = s.branch_id
      WHERE s.id = ?
    `).get(targetStaffId);
    if (!staffRow) return res.status(404).json({ error: 'Staff record not found' });

    if (!selfieData || String(selfieData).trim().length < 20) {
      return res.status(400).json({ error: 'Live camera selfie capture is required for Mobile Geo-Attendance punch.' });
    }

    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const nowIso = now.toISOString();
    const isOut = String(punchType || 'IN').toUpperCase() === 'OUT';
    const existing = db.prepare('SELECT * FROM attendance WHERE staff_id = ? AND attendance_date = ?').get(targetStaffId, date);

    const checkInTime = isOut ? (existing?.check_in_time || hhmm) : hhmm;
    const checkOutTime = isOut ? hhmm : (existing?.check_out_time || '');
    const resolvedLoc = String(locationLabel || '').trim() || (staffRow.branch_name ? `${staffRow.branch_name} Field Zone` : 'Field Geo-Fence');
    const resolvedRemarks = String(remarks || '').trim() || `Selfie ${isOut ? 'Punch-Out' : 'Punch-In'} (${resolvedLoc})`;

    db.prepare(`
      INSERT INTO attendance
        (staff_id, attendance_date, status, check_in_time, check_out_time, remarks, selfie_data, gps_lat, gps_lng, location_label, punch_source, punched_at)
      VALUES (?, ?, 'PRESENT', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(staff_id, attendance_date) DO UPDATE SET
        status = 'PRESENT',
        check_in_time = excluded.check_in_time,
        check_out_time = excluded.check_out_time,
        remarks = excluded.remarks,
        selfie_data = excluded.selfie_data,
        gps_lat = COALESCE(excluded.gps_lat, attendance.gps_lat),
        gps_lng = COALESCE(excluded.gps_lng, attendance.gps_lng),
        location_label = excluded.location_label,
        punch_source = excluded.punch_source,
        punched_at = excluded.punched_at
    `).run(
      targetStaffId,
      date,
      checkInTime,
      checkOutTime,
      resolvedRemarks,
      String(selfieData),
      gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
      gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
      resolvedLoc,
      String(punchSource || 'MOBILE_APP'),
      nowIso
    );

    logAudit(db, {
      actorId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role_code,
      branchId: staffRow.branch_id,
      moduleKey: 'staff_role',
      actionType: 'CREATE',
      entityType: 'SELFIE_ATTENDANCE',
      entityId: staffRow.employee_code,
      summary: `${staffRow.full_name} selfie ${isOut ? 'Punch-Out' : 'Punch-In'} at ${hhmm} (${resolvedLoc})`
    });

    const saved = db.prepare(`
      SELECT s.id AS staff_id, s.employee_code, s.full_name, s.branch_id, r.role_name, b.branch_name,
             a.attendance_date, a.status, a.check_in_time, a.check_out_time, a.remarks,
             a.selfie_data, a.gps_lat, a.gps_lng, a.location_label, a.punch_source, a.punched_at
      FROM attendance a
      JOIN staff s ON s.id = a.staff_id
      JOIN roles r ON r.id = s.role_id
      LEFT JOIN branches b ON b.id = s.branch_id
      WHERE a.staff_id = ? AND a.attendance_date = ?
    `).get(targetStaffId, date);

    res.status(201).json({ ok: true, record: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/attendance/monthly-summary', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const month = String(req.query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT s.id AS staff_id, s.employee_code, s.full_name, s.branch_id, r.role_name, b.branch_name,
           COALESCE(SUM(CASE WHEN a.status = 'PRESENT' THEN 1 ELSE 0 END), 0) AS present_days,
           COALESCE(SUM(CASE WHEN a.status = 'HALF_DAY' THEN 1 ELSE 0 END), 0) AS half_days,
           COALESCE(SUM(CASE WHEN a.status = 'LEAVE' THEN 1 ELSE 0 END), 0) AS leave_days,
           COALESCE(SUM(CASE WHEN a.status = 'ABSENT' THEN 1 ELSE 0 END), 0) AS absent_days,
           COUNT(a.id) AS marked_days
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    LEFT JOIN attendance a ON a.staff_id = s.id AND substr(a.attendance_date, 1, 7) = ?
    WHERE s.status = 'ACTIVE' ${scope.sql}
    GROUP BY s.id ORDER BY s.full_name ASC
  `;
  const rows = db.prepare(sql).all(month, ...scope.params).map((r) => ({
    ...r,
    effective_days: round2(Number(r.present_days) + Number(r.half_days) * 0.5)
  }));
  res.json({ month, rows });
});

// ============================================================================
// 4B. SALARY SLIPS MODULE
// ============================================================================
router.get('/salary-slips', requireAuth, requirePerm('staff_role', 'view'), (req, res) => {
  const { month = '', branchId = '', staffId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT ss.*, s.employee_code, s.full_name, s.mobile, s.joined_date,
           r.role_name, b.branch_name, cb.full_name AS created_by_name
    FROM salary_slips ss
    JOIN staff s ON s.id = ss.staff_id
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN branches b ON b.id = s.branch_id
    LEFT JOIN staff cb ON cb.id = ss.created_by
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (month) { sql += ' AND ss.salary_month = ?'; params.push(String(month).slice(0, 7)); }
  if (staffId) { sql += ' AND ss.staff_id = ?'; params.push(Number(staffId)); }
  sql += ' ORDER BY ss.salary_month DESC, ss.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/salary-slips', requireAuth, requirePerm('staff_role', 'create'), (req, res) => {
  try {
    const {
      staffId, salaryMonth, workingDays = 26,
      basicPay = 0, allowances = 0, incentives = 0, deductions = 0,
      paymentMode = 'BANK', remarks = '', linkAttendance = true
    } = req.body || {};

    if (!staffId || !salaryMonth || !/^\d{4}-\d{2}$/.test(String(salaryMonth))) {
      return res.status(400).json({ error: 'Staff member and valid salary month (YYYY-MM) are required' });
    }

    const saved = runInTransaction((tx) => {
      const staffRow = tx.prepare('SELECT id, full_name FROM staff WHERE id = ?').get(Number(staffId));
      if (!staffRow) throw new Error('Staff account not found');

      const attAgg = tx.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN status = 'PRESENT' THEN 1 ELSE 0 END), 0) AS present_days,
          COALESCE(SUM(CASE WHEN status = 'HALF_DAY' THEN 1 ELSE 0 END), 0) AS half_days,
          COALESCE(SUM(CASE WHEN status = 'LEAVE' THEN 1 ELSE 0 END), 0) AS leave_days,
          COALESCE(SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END), 0) AS absent_days
        FROM attendance
        WHERE staff_id = ? AND substr(attendance_date, 1, 7) = ?
      `).get(Number(staffId), String(salaryMonth));

      const wDays = Math.max(1, Number(workingDays || 26));
      const pDays = Number(attAgg?.present_days || 0);
      const hDays = Number(attAgg?.half_days || 0);
      const lDays = Number(attAgg?.leave_days || 0);
      const aDays = Number(attAgg?.absent_days || 0);

      const basic = round2(basicPay);
      const allow = round2(allowances);
      const inc = round2(incentives);
      const ded = round2(deductions);

      const dailyRate = round2(basic / wDays);
      const unpaidUnits = linkAttendance ? round2(aDays + hDays * 0.5) : 0;
      const attDeduction = linkAttendance ? round2(Math.min(basic, unpaidUnits * dailyRate)) : 0;
      const netPay = round2(Math.max(0, basic + allow + inc - ded - attDeduction));

      const existing = tx.prepare('SELECT id, slip_no FROM salary_slips WHERE staff_id = ? AND salary_month = ?')
        .get(Number(staffId), String(salaryMonth));

      const monthTag = String(salaryMonth).replace('-', '');
      let slipNo = existing?.slip_no;
      if (!slipNo) {
        const cnt = tx.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM salary_slips').get().m + 1;
        slipNo = `SLIP-${monthTag}-${String(cnt).padStart(4, '0')}`;
      }

      tx.prepare(`
        INSERT INTO salary_slips
          (slip_no, staff_id, salary_month, working_days, present_days, half_days, leave_days, absent_days,
           basic_pay, allowances, incentives, deductions, attendance_deduction, net_pay, payment_mode, remarks, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(staff_id, salary_month) DO UPDATE SET
          working_days = excluded.working_days,
          present_days = excluded.present_days,
          half_days = excluded.half_days,
          leave_days = excluded.leave_days,
          absent_days = excluded.absent_days,
          basic_pay = excluded.basic_pay,
          allowances = excluded.allowances,
          incentives = excluded.incentives,
          deductions = excluded.deductions,
          attendance_deduction = excluded.attendance_deduction,
          net_pay = excluded.net_pay,
          payment_mode = excluded.payment_mode,
          remarks = excluded.remarks,
          created_by = excluded.created_by
      `).run(
        slipNo, Number(staffId), String(salaryMonth), wDays, pDays, hDays, lDays, aDays,
        basic, allow, inc, ded, attDeduction, netPay, paymentMode || 'BANK', remarks || '', req.user.id
      );

      return tx.prepare(`
        SELECT ss.*, s.employee_code, s.full_name, s.mobile, s.joined_date,
               r.role_name, b.branch_name, cb.full_name AS created_by_name
        FROM salary_slips ss
        JOIN staff s ON s.id = ss.staff_id
        JOIN roles r ON r.id = s.role_id
        LEFT JOIN branches b ON b.id = s.branch_id
        LEFT JOIN staff cb ON cb.id = ss.created_by
        WHERE ss.staff_id = ? AND ss.salary_month = ?
      `).get(Number(staffId), String(salaryMonth));
    });

    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/salary-slips/:id', requireAuth, requirePerm('staff_role', 'delete'), (req, res) => {
  try {
    db.prepare('DELETE FROM salary_slips WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// 5. SETTINGS & BACKUP / RESTORE
// ============================================================================
router.get('/settings', requireAuth, (_req, res) => {
  const rows = db.prepare('SELECT setting_key, setting_value FROM app_settings').all();
  const out = {};
  for (const r of rows) {
    out[r.setting_key] = JSON.parse(r.setting_value);
  }
  res.json(out);
});

router.put('/settings/:key', requireAuth, requirePerm('settings', 'edit'), (req, res) => {
  db.prepare(`
    INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value
  `).run(req.params.key, JSON.stringify(req.body || {}));
  res.json({ ok: true });
});

router.get('/backup/export', requireAuth, requirePerm('settings', 'view'), (_req, res) => {
  const tables = [
    'branches', 'locations', 'customers', 'groups_master', 'group_members', 'customer_surveys',
    'schemes', 'scheme_schedules', 'loans', 'loan_installments', 'collections', 'settlements',
    'accounting_ledgers', 'vouchers', 'day_book', 'journal_lines', 'income_expense_entries', 'fund_transfers', 'app_settings'
  ];
  const snapshot = { exportedAt: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    snapshot.tables[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  res.json(snapshot);
});

router.post('/settings/reset-demo-data', requireAuth, requirePerm('settings', 'edit'), (req, res) => {
  try {
    const confirmText = String(req.body?.confirmText || '').trim().toUpperCase();
    if (confirmText !== 'RESET') {
      return res.status(400).json({ error: 'Please type RESET to confirm clearing test/demo data.' });
    }

    const clearCustomersAndGroups = req.body?.clearCustomersAndGroups !== false;
    const clearLocations = Boolean(req.body?.clearLocations && clearCustomersAndGroups);

    const tablesChildFirst = [
      'enach_debits',
      'enach_mandates',
      'penalty_waivers',
      'member_savings_ledger',
      'group_meeting_attendance',
      'loan_documents',
      'loan_stage_logs',
      'settlements',
      'collections',
      'loan_installments',
      'loans',
      'group_loan_batches',
      'customer_surveys',
      'journal_lines',
      'day_book',
      'vouchers',
      'income_expense_entries',
      'fund_transfers',
      'cash_transfers',
      'cash_denominations',
      'attendance',
      'salary_slips',
      'audit_logs',
      'notification_logs'
    ];
    if (clearCustomersAndGroups) {
      tablesChildFirst.push('group_members', 'groups_master', 'customers');
    }
    if (clearLocations) {
      tablesChildFirst.push('locations');
    }

    const clearedCounts = {};
    runInTransaction((tx) => {
      for (const tbl of tablesChildFirst) {
        const cntRow = tx.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get();
        clearedCounts[tbl] = Number(cntRow?.cnt || 0);
        tx.prepare(`DELETE FROM ${tbl}`).run();
      }

      // Reset ledger opening & cash/bank current balances to zero while keeping all Account Groups & Ledgers intact
      tx.prepare('UPDATE accounting_ledgers SET opening_balance = 0').run();
      tx.prepare('UPDATE cash_bank_accounts SET current_balance = 0').run();

      // MySQL AUTO_INCREMENT remains monotonic after rows are removed; keep its counters stable.

      // Mark demo data cleared & keep sample seed flags true so demo records do not reappear on restart
      const persistFlags = [
        'demo_data_cleared',
        'approval_samples_seeded_v1',
        'attendance_samples_seeded_v1',
        'grt_samples_seeded_v1',
        'survey_samples_seeded_v1',
        'feature_upgrades_seeded_v1',
        'monthly_interest_sample_seeded_v1',
        'ops_features_seeded_v1'
      ];
      const setStmt = tx.prepare(`
        INSERT INTO app_settings (setting_key, setting_value) VALUES (?, 'true')
        ON CONFLICT(setting_key) DO UPDATE SET setting_value = 'true'
      `);
      for (const flagKey of persistFlags) {
        setStmt.run(flagKey);
      }
    });

    const rolesCount = db.prepare('SELECT COUNT(*) AS cnt FROM roles').get().cnt;
    const ledgersCount = db.prepare('SELECT COUNT(*) AS cnt FROM accounting_ledgers').get().cnt;
    const prefixCfgRow = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'prefix_settings'").get();
    const prefixSettings = prefixCfgRow ? JSON.parse(prefixCfgRow.setting_value) : {};

    res.json({
      ok: true,
      cleared: clearedCounts,
      preserved: {
        rolesCount,
        ledgersCount,
        prefixSettings
      },
      nextDefaultIds: {
        groupLoan: generatePrefixedCode(db, 'groupLoan', 'loans', 'loan_no'),
        individualLoan: generatePrefixedCode(db, 'individualLoan', 'loans', 'loan_no'),
        customer: generatePrefixedCode(db, 'customer', 'customers', 'customer_code'),
        group: generatePrefixedCode(db, 'group', 'groups_master', 'group_code'),
        survey: generatePrefixedCode(db, 'survey', 'customer_surveys', 'survey_code'),
        receipt: generatePrefixedCode(db, 'receipt', 'collections', 'receipt_no'),
        voucher: generatePrefixedCode(db, 'voucher', 'vouchers', 'voucher_no'),
        cashTransfer: generatePrefixedCode(db, 'cashTransfer', 'cash_transfers', 'transfer_no')
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to reset demo/test data' });
  }
});

router.post('/backup/restore', requireAuth, requirePerm('settings', 'edit'), (req, res) => {
  try {
    const { tables } = req.body || {};
    if (!tables || typeof tables !== 'object') {
      return res.status(400).json({ error: 'Invalid backup snapshot format' });
    }
    const allowedTables = [
      'branches', 'locations', 'customers', 'groups_master', 'group_members', 'customer_surveys',
      'schemes', 'scheme_schedules', 'loans', 'loan_installments', 'collections', 'settlements',
      'accounting_ledgers', 'vouchers', 'day_book', 'journal_lines', 'income_expense_entries', 'fund_transfers', 'app_settings'
    ];
    runInTransaction((tx) => {
      tx.exec('PRAGMA foreign_keys = OFF;');
      for (const table of [...allowedTables].reverse()) {
        if (Array.isArray(tables[table])) {
          tx.prepare(`DELETE FROM ${table}`).run();
        }
      }
      for (const table of allowedTables) {
        const rows = tables[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const cols = Object.keys(rows[0]).filter((c) => /^[a-zA-Z0-9_]+$/.test(c));
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = tx.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map((c) => r[c] ?? null));
        }
      }
      tx.exec('PRAGMA foreign_keys = ON;');
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
