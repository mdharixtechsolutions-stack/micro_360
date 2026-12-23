import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../config/api';
import { COLORS } from '../../utils/theme';

const SCOPES = ['OWN', 'BRANCH', 'ALL_BRANCHES'];
const DASHBOARD_WIDGETS = [
  ['group_active_loans', 'Active Group Loans'], ['group_closed_loans', 'Closed Group Loans'], ['group_total_members', 'Total Members'], ['group_total_groups', 'Total Groups'], ['group_active_groups', 'Active Groups'], ['group_today_collection', 'Group Today Collection'], ['group_outstanding', 'Group Outstanding'],
  ['individual_active_loans', 'Active Individual Loans'], ['individual_closed_loans', 'Closed Individual Loans'], ['individual_total_customers', 'Total Customers'], ['individual_today_collection', 'Individual Today Collection'], ['individual_monthly_interest', 'Monthly Interest Loans'], ['individual_outstanding', 'Individual Outstanding'],
  ['cash_balance', 'Cash in Hand Balance'], ['bank_balance', 'Bank Account Balance'], ['portfolio_intelligence', 'Portfolio Intelligence, PAR, and Today Dues'], ['risk_alerts', 'Collection Risk Alerts'], ['agent_summary', 'Agent Collection Summary'], ['branch_performance', 'Live Branch Performance']
];
const MODULE_LABELS = {
  dashboard: 'Dashboard', master: 'Master', customer: 'Customer', entry: 'Loan Entry', billing: 'Billing',
  pending_list: 'Pending List', reports: 'Reports', accounts: 'Accounts', staff_role: 'Staff & Role', settings: 'Settings'
};
const STAFF_SCREENS = [
  ['dashboard', 'Dashboard', 'Core', 'dashboard'],
  ['master.locations', 'Location / Center Master', 'Master', 'master'], ['master.groups', 'Group Master', 'Master', 'master'], ['master.schemes', 'Scheme Master', 'Master', 'master'],
  ['customer', 'Customer', 'Operations', 'customer'], ['entry.group_loan', 'Group Loan', 'Loan Entry', 'entry'], ['entry.individual_loan', 'Individual Loan', 'Loan Entry', 'entry'], ['entry.survey_entry', 'Survey Entry', 'Loan Entry', 'entry'],
  ['billing.emi_collection', 'EMI Collection', 'Billing', 'billing'], ['billing.preclosure', 'Pre-Closure', 'Billing', 'billing'], ['pending_list', 'Pending List', 'Operations', 'pending_list'],
  ['reports.demand_vs_collection', 'Demand Report', 'Reports', 'reports'], ['reports.par', 'PAR Report', 'Reports', 'reports'], ['reports.ledger_statements', 'Ledger Statements', 'Reports', 'reports'], ['reports.loan', 'Loan Portfolio Report', 'Reports', 'reports'], ['reports.group_wise', 'Group-wise Report', 'Reports', 'reports'], ['reports.individual_loan', 'Individual Loan Report', 'Reports', 'reports'], ['reports.collection', 'Collection Register', 'Reports', 'reports'], ['reports.bill_reports', 'Bill Reports', 'Reports', 'reports'], ['reports.principal_outstanding', 'Principal Outstanding', 'Reports', 'reports'], ['reports.interest_outstanding', 'Interest Outstanding', 'Reports', 'reports'], ['reports.total_amount_reports', 'Total Amount Reports', 'Reports', 'reports'], ['reports.doc_reports', 'Document Reports', 'Reports', 'reports'], ['reports.branch_wise', 'Branch-wise Report', 'Reports', 'reports'], ['reports.staff_wise', 'Staff-wise Report', 'Reports', 'reports'],
  ['accounts.ledger_create', 'Ledger Create', 'Accounts', 'accounts'], ['accounts.voucher', 'Voucher', 'Accounts', 'accounts'], ['accounts.day_book', 'Day Book', 'Accounts', 'accounts'], ['accounts.cash_book', 'Cash Book', 'Accounts', 'accounts'], ['accounts.bank_book', 'Bank Book', 'Accounts', 'accounts'], ['accounts.trial_balance', 'Trial Balance', 'Accounts', 'accounts'], ['accounts.profit_loss', 'Profit & Loss', 'Accounts', 'accounts'], ['accounts.balance_sheet', 'Balance Sheet', 'Accounts', 'accounts'],
  ['staff_role.management', 'Staff & Role Management', 'Administration', 'staff_role'], ['staff_role.attendance', 'Attendance', 'Administration', 'staff_role'], ['staff_role.salary_slip', 'Salary Slip', 'Administration', 'staff_role'],
  ['settings.company_branch', 'Company & Branch Settings', 'Administration', 'settings'], ['settings.prefix_settings', 'Prefix Settings', 'Administration', 'settings'], ['settings.receipt_design', 'Receipt Design', 'Administration', 'settings'], ['settings.multi_language', 'Multi-Language', 'Administration', 'settings'], ['settings.loan_application_design', 'Loan Application Design', 'Administration', 'settings'], ['settings.api_integrations', 'API Integrations', 'Administration', 'settings']
].map(([screenKey, label, group, moduleKey]) => ({ screenKey, label, group, moduleKey }));

function presetScreenPermissions(roleCode) {
  const code = String(roleCode || '').toUpperCase();
  return STAFF_SCREENS.map((screen) => {
    if (code === 'SUPER_ADMIN') return { screenKey: screen.screenKey, access: true, create: true, view: true, edit: true, delete: true };
    if (['MANAGER', 'BRANCH_MANAGER', 'ADMIN'].includes(code)) {
      const settings = screen.moduleKey === 'settings';
      return { screenKey: screen.screenKey, access: true, create: !settings, view: true, edit: !settings, delete: false };
    }
    if (['OFFICE_STAFF', 'STAFF', 'ACCOUNTANT'].includes(code)) {
      const allowed = ['dashboard', 'customer', 'entry', 'billing', 'pending_list', 'reports', 'master'].includes(screen.moduleKey);
      const mutate = ['customer', 'entry', 'billing', 'pending_list'].includes(screen.moduleKey);
      return { screenKey: screen.screenKey, access: allowed, create: mutate, view: allowed, edit: mutate && screen.moduleKey !== 'billing', delete: false };
    }
    const allowed = ['dashboard', 'customer', 'entry', 'billing', 'pending_list'].includes(screen.moduleKey) && screen.screenKey !== 'billing.preclosure';
    return { screenKey: screen.screenKey, access: allowed, create: ['billing', 'customer', 'entry'].includes(screen.moduleKey), view: allowed, edit: false, delete: false };
  });
}

function normalizeStaffScreenPermissions(saved, roleCode) {
  if (!Array.isArray(saved) || saved.length === 0) return presetScreenPermissions(roleCode);
  const savedMap = new Map(saved.map((row) => [row.screen_key || row.screenKey, row]));
  return STAFF_SCREENS.map((screen) => {
    const row = savedMap.get(screen.screenKey) || {};
    return { screenKey: screen.screenKey, access: Boolean(row.has_access ?? row.access), create: Boolean(row.can_create ?? row.create), view: Boolean(row.can_view ?? row.view), edit: Boolean(row.can_edit ?? row.edit), delete: Boolean(row.can_delete ?? row.delete) };
  });
}

export default function StaffRoleScreen({ route, navigation }) {
  const { hasPermission } = useAuth();
  const [section, setSection] = useState(route?.params?.section || (route?.name === 'Roles' ? 'ROLES' : 'STAFF'));
  const [staff, setStaff] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [choice, setChoice] = useState('');
  const [form, setForm] = useState({ employeeCode: '', fullName: '', mobile: '', email: '', username: '', password: '', roleId: '', branchId: '', status: 'ACTIVE', dataScope: '' });
  const [screenPermissions, setScreenPermissions] = useState(presetScreenPermissions('COLLECTION_AGENT'));
  const [dashboardPermissions, setDashboardPermissions] = useState(Object.fromEntries(DASHBOARD_WIDGETS.map(([key]) => [key, true])));

  const load = useCallback(async () => {
    setError('');
    try {
      const [staffRows, roleRes, branchRows] = await Promise.all([
        apiFetch('/staff'), apiFetch('/roles'), apiFetch('/master/branches')
      ]);
      setStaff(Array.isArray(staffRows) ? staffRows : []);
      setRoles(Array.isArray(roleRes?.roles) ? roleRes.roles : []);
      setPermissions(Array.isArray(roleRes?.permissions) ? roleRes.permissions : []);
      setBranches(Array.isArray(branchRows) ? branchRows : []);
    } catch (err) { setError(err.message || 'Unable to load staff and role data.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  const visibleStaff = useMemo(() => staff.filter((row) => `${row.full_name} ${row.employee_code} ${row.mobile} ${row.role_name} ${row.branch_name}`.toLowerCase().includes(query.toLowerCase())), [staff, query]);
  const selectedRole = roles.find((row) => String(row.id) === String(form.roleId));
  const selectedBranch = branches.find((row) => String(row.id) === String(form.branchId));
  const choices = choice === 'role' ? roles : choice === 'branch' ? branches : [];

  const startCreate = async () => {
    setEditingId(null);
    const defaultRole = roles.find((role) => role.role_code === 'COLLECTION_AGENT') || roles[0];
    setForm({ employeeCode: '', fullName: '', mobile: '', email: '', username: '', password: '', roleId: defaultRole ? String(defaultRole.id) : '', branchId: branches[0]?.id ? String(branches[0].id) : '', status: 'ACTIVE', dataScope: '' });
    setScreenPermissions(presetScreenPermissions(defaultRole?.role_code || 'COLLECTION_AGENT'));
    setDashboardPermissions(Object.fromEntries(DASHBOARD_WIDGETS.map(([key]) => [key, true])));
    setError('');
    try { const next = await apiFetch('/staff/next-id'); setForm((prev) => ({ ...prev, employeeCode: next.staffId || '' })); } catch (_) {}
    setCreateOpen(true);
  };

  const startEdit = (person) => {
    setError('');
    apiFetch(`/staff/${person.id}`).then((full) => {
      setEditingId(full.id);
      setForm({ employeeCode: full.employee_code || '', fullName: full.full_name || '', mobile: full.mobile || '', email: full.email || '', username: full.username || '', password: '', roleId: String(full.role_id || ''), branchId: full.branch_id ? String(full.branch_id) : '', status: full.status || 'ACTIVE', dataScope: full.staff_data_scope || '' });
      setScreenPermissions(normalizeStaffScreenPermissions(full.screenPermissions, full.role_code));
      const savedDashboard = Object.fromEntries((full.dashboardPermissions || []).map((row) => [row.widget_key, Boolean(row.can_view)]));
      setDashboardPermissions(Object.fromEntries(DASHBOARD_WIDGETS.map(([key]) => [key, savedDashboard[key] ?? true])));
      setCreateOpen(true);
    }).catch((err) => setError(err.message || 'Unable to load staff permissions.'));
  };

  const toggleScreenPermission = (screenKey, field) => {
    setScreenPermissions((current) => current.map((row) => row.screenKey === screenKey ? { ...row, [field]: !row[field] } : row));
  };
  const toggleDashboardPermission = (widgetKey) => setDashboardPermissions((current) => ({ ...current, [widgetKey]: !current[widgetKey] }));

  const createStaff = async () => {
    setSaving(true); setError('');
    try {
      const payload = { ...form, roleId: Number(form.roleId), branchId: form.branchId ? Number(form.branchId) : null, screenPermissions, dashboardPermissions: DASHBOARD_WIDGETS.map(([widgetKey]) => ({ widgetKey, canView: Boolean(dashboardPermissions[widgetKey]) })) };
      await apiFetch(editingId ? `/staff/${editingId}` : '/staff', { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      setCreateOpen(false); await load();
    } catch (err) { setError(err.message || 'Unable to create staff account.'); }
    finally { setSaving(false); }
  };

  const updateScope = async (role) => {
    const current = role.data_scope || (role.role_code === 'SUPER_ADMIN' ? 'ALL_BRANCHES' : 'BRANCH');
    const next = role.role_code === 'SUPER_ADMIN' ? 'ALL_BRANCHES' : SCOPES[(SCOPES.indexOf(current) + 1) % SCOPES.length];
    try {
      await apiFetch(`/roles/${role.id}/scope`, { method: 'PUT', body: JSON.stringify({ dataScope: next }) });
      await load();
    } catch (err) { setError(err.message || 'Unable to update role data scope.'); }
  };

  const toggleRolePermission = async (role, moduleKey, action) => {
    const rolePerms = permissions.filter((perm) => String(perm.role_id) === String(role.id));
    const nextPerms = rolePerms.map((perm) => ({
      moduleKey: perm.module_key,
      create: Boolean(perm.can_create), view: Boolean(perm.can_view),
      edit: Boolean(perm.can_edit), delete: Boolean(perm.can_delete)
    }));
    let target = nextPerms.find((perm) => perm.moduleKey === moduleKey);
    if (!target) { target = { moduleKey, create: false, view: false, edit: false, delete: false }; nextPerms.push(target); }
    target[action] = !target[action];
    try {
      await apiFetch(`/roles/${role.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: nextPerms, dataScope: role.data_scope || 'BRANCH' })
      });
      await load();
    } catch (err) { setError(err.message || 'Unable to update role permissions.'); }
  };

  const toggleSection = (next) => { setSection(next); setQuery(''); };
  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={styles.title}>{section === 'STAFF' ? 'Staff' : 'Roles'}</Text>
        <Text style={styles.subtitle}>CRM staff accounts, role permissions, and data visibility settings.</Text>
        <View style={styles.switcher}>
          <TouchableOpacity style={[styles.switch, section === 'STAFF' && styles.switchActive]} onPress={() => toggleSection('STAFF')}><Text style={[styles.switchText, section === 'STAFF' && styles.switchTextActive]}>Staff ({staff.length})</Text></TouchableOpacity>
          <TouchableOpacity style={[styles.switch, section === 'ROLES' && styles.switchActive]} onPress={() => toggleSection('ROLES')}><Text style={[styles.switchText, section === 'ROLES' && styles.switchTextActive]}>Roles ({roles.length})</Text></TouchableOpacity>
        </View>
        {section === 'STAFF' && hasPermission('staff_role', 'create') ? <TouchableOpacity style={styles.createButton} onPress={startCreate}><Text style={styles.createText}>＋ Add Staff</Text></TouchableOpacity> : null}
        <TextInput value={query} onChangeText={setQuery} style={styles.search} placeholder={section === 'STAFF' ? 'Search staff, role, branch...' : 'Search role...'} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {loading ? <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} /> : section === 'STAFF' ? (
          visibleStaff.length ? visibleStaff.map((person) => (
            <View key={person.id} style={styles.card}>
              <View style={styles.cardTop}><Text style={styles.name}>{person.full_name}</Text><Text style={[styles.badge, person.status === 'ACTIVE' ? styles.activeBadge : styles.inactiveBadge]}>{person.status}</Text></View>
              <Text style={styles.meta}>{person.employee_code} · {person.role_name}</Text>
              <Text style={styles.meta}>{person.mobile}{person.email ? ` · ${person.email}` : ''}</Text>
              <Text style={styles.meta}>{person.branch_name || 'No branch'} · Data scope: {person.data_scope || 'BRANCH'}</Text>
              <Text style={styles.meta}>Login window: {person.login_time_from || '00:00'}–{person.login_time_to || '23:59'}</Text>
              {hasPermission('staff_role', 'edit') ? <TouchableOpacity style={styles.editButton} onPress={() => startEdit(person)}><Text style={styles.scopeAction}>Edit staff</Text></TouchableOpacity> : null}
            </View>
          )) : <Text style={styles.empty}>No staff records found.</Text>
        ) : roles.filter((role) => `${role.role_name} ${role.role_code}`.toLowerCase().includes(query.toLowerCase())).map((role) => {
          const rolePerms = permissions.filter((perm) => String(perm.role_id) === String(role.id));
          const activeCount = rolePerms.filter((perm) => perm.can_view || perm.can_create || perm.can_edit || perm.can_delete).length;
          const moduleRows = Object.keys(MODULE_LABELS).map((moduleKey) => rolePerms.find((perm) => perm.module_key === moduleKey) || ({ role_id: role.id, module_key: moduleKey, can_view: 0, can_create: 0, can_edit: 0, can_delete: 0 }));
          return (
            <View key={role.id} style={styles.card}>
              <View style={styles.cardTop}><Text style={styles.name}>{role.role_name}</Text><Text style={styles.meta}>{role.role_code}</Text></View>
              <View style={styles.scopeRow}><Text style={styles.meta}>Data scope: {role.data_scope || 'BRANCH'}</Text>{hasPermission('staff_role', 'edit') ? <TouchableOpacity disabled={role.role_code === 'SUPER_ADMIN'} onPress={() => updateScope(role)}><Text style={[styles.scopeAction, role.role_code === 'SUPER_ADMIN' && styles.disabledText]}>Change scope</Text></TouchableOpacity> : null}</View>
              <Text style={styles.meta}>{activeCount} modules have permissions</Text>
              {moduleRows.map((perm) => (
                <View key={`${role.id}-${perm.module_key}`} style={styles.permissionRow}>
                  <Text style={styles.permissionModule}>{MODULE_LABELS[perm.module_key] || perm.module_key}</Text>
                  <View style={styles.permissionActions}>
                    {['view', 'create', 'edit', 'delete'].map((action) => {
                      const col = `can_${action}`;
                      const enabled = Boolean(perm[col]);
                      return <TouchableOpacity key={action} disabled={!hasPermission('staff_role', 'edit') || role.role_code === 'SUPER_ADMIN'} onPress={() => toggleRolePermission(role, perm.module_key, action)} style={[styles.permissionPill, enabled && styles.permissionPillOn, (!hasPermission('staff_role', 'edit') || role.role_code === 'SUPER_ADMIN') && styles.disabled]}><Text style={[styles.permissionPillText, enabled && styles.permissionPillTextOn]}>{action}</Text></TouchableOpacity>;
                    })}
                  </View>
                </View>
              ))}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={createOpen} animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalPage}><View style={styles.modalHeader}><Text style={styles.modalTitle}>{editingId ? 'Edit Staff' : 'Add Staff'}</Text><TouchableOpacity onPress={() => setCreateOpen(false)}><Text style={styles.action}>Close</Text></TouchableOpacity></View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={styles.label}>Employee code</Text><TextInput style={styles.input} value={form.employeeCode} onChangeText={(value) => setForm({ ...form, employeeCode: value })} />
            <Text style={styles.label}>Full name *</Text><TextInput style={styles.input} value={form.fullName} onChangeText={(value) => setForm({ ...form, fullName: value })} />
            <Text style={styles.label}>Mobile *</Text><TextInput style={styles.input} keyboardType="phone-pad" value={form.mobile} onChangeText={(value) => setForm({ ...form, mobile: value })} />
            <Text style={styles.label}>Email</Text><TextInput style={styles.input} keyboardType="email-address" autoCapitalize="none" value={form.email} onChangeText={(value) => setForm({ ...form, email: value })} />
            <TouchableOpacity style={styles.selector} onPress={() => setChoice('role')}><Text style={styles.label}>Role *</Text><Text style={styles.selectorValue}>{selectedRole?.role_name || 'Select role'}</Text></TouchableOpacity>
            <TouchableOpacity style={styles.selector} onPress={() => setChoice('branch')}><Text style={styles.label}>Branch</Text><Text style={styles.selectorValue}>{selectedBranch?.branch_name || 'Select branch'}</Text></TouchableOpacity>
            <Text style={styles.label}>Username (defaults to mobile)</Text><TextInput style={styles.input} autoCapitalize="none" value={form.username} onChangeText={(value) => setForm({ ...form, username: value })} />
            <Text style={styles.label}>{editingId ? 'New password (optional)' : 'Temporary password (minimum 6 chars) *'}</Text><TextInput style={styles.input} secureTextEntry value={form.password} onChangeText={(value) => setForm({ ...form, password: value })} />
            <View style={styles.matrixCard}>
              <Text style={styles.matrixTitle}>Screen access</Text>
              <Text style={styles.matrixHint}>Set access and Create / View / Edit / Delete independently for each CRM screen.</Text>
              {STAFF_SCREENS.map((screen) => {
                const permission = screenPermissions.find((row) => row.screenKey === screen.screenKey) || {};
                return <View key={screen.screenKey} style={styles.matrixRow}>
                  <Text style={styles.matrixLabel}>{screen.label}</Text>
                  <View style={styles.matrixButtons}>
                    {['access', 'view', 'create', 'edit', 'delete'].map((key) => <TouchableOpacity key={key} onPress={() => toggleScreenPermission(screen.screenKey, key)} style={[styles.matrixButton, permission[key] && styles.matrixButtonOn]}><Text style={[styles.matrixButtonText, permission[key] && styles.matrixButtonTextOn]}>{key === 'access' ? 'Access' : key[0].toUpperCase()}</Text></TouchableOpacity>)}
                  </View>
                </View>;
              })}
            </View>
            <View style={styles.matrixCard}>
              <Text style={styles.matrixTitle}>Dashboard card access</Text>
              <Text style={styles.matrixHint}>Each dashboard metric can be allowed or hidden separately for this staff account.</Text>
              {DASHBOARD_WIDGETS.map(([key, label]) => <TouchableOpacity key={key} onPress={() => toggleDashboardPermission(key)} style={styles.dashboardPermRow}>
                <Text style={styles.dashboardPermLabel}>{label}</Text>
                <Text style={[styles.dashboardPermValue, dashboardPermissions[key] ? styles.allowed : styles.denied]}>{dashboardPermissions[key] ? 'Allowed' : 'Hidden'}</Text>
              </TouchableOpacity>)}
            </View>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <TouchableOpacity disabled={saving} style={[styles.createButton, saving && styles.disabled]} onPress={createStaff}>{saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.createText}>{editingId ? 'Update Staff' : 'Save Staff'}</Text>}</TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
      <Modal visible={Boolean(choice)} transparent animationType="slide" onRequestClose={() => setChoice('')}>
        <View style={styles.overlay}><View style={styles.choicePanel}><Text style={styles.modalTitle}>Select {choice}</Text><ScrollView>{choices.map((item) => <TouchableOpacity key={item.id} style={styles.choiceItem} onPress={() => { setForm({ ...form, [choice === 'role' ? 'roleId' : 'branchId']: String(item.id) }); if (choice === 'role' && !editingId) setScreenPermissions(presetScreenPermissions(item.role_code)); setChoice(''); }}><Text style={styles.choiceText}>{choice === 'role' ? item.role_name : item.branch_name}</Text></TouchableOpacity>)}</ScrollView><TouchableOpacity onPress={() => setChoice('')} style={styles.cancel}><Text style={styles.action}>Cancel</Text></TouchableOpacity></View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg }, content: { padding: 14, paddingBottom: 28 }, title: { color: COLORS.slate900, fontSize: 22, fontWeight: '800' }, subtitle: { color: COLORS.slate500, fontSize: 12, marginTop: 4, marginBottom: 12 },
  switcher: { flexDirection: 'row', backgroundColor: COLORS.surface, borderRadius: 11, borderWidth: 1, borderColor: COLORS.border, padding: 4, marginBottom: 10 }, switch: { flex: 1, padding: 9, borderRadius: 8, alignItems: 'center' }, switchActive: { backgroundColor: COLORS.primary }, switchText: { color: COLORS.slate700, fontSize: 12, fontWeight: '700' }, switchTextActive: { color: COLORS.white },
  createButton: { backgroundColor: COLORS.primary, borderRadius: 10, padding: 12, alignItems: 'center', marginBottom: 9 }, createText: { color: COLORS.white, fontSize: 13, fontWeight: '800' }, search: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9, marginBottom: 9, color: COLORS.slate900 }, error: { color: COLORS.rose, backgroundColor: COLORS.roseSoft, padding: 9, borderRadius: 8, marginBottom: 9, fontSize: 12 }, loader: { marginTop: 30 },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 11, padding: 12, marginBottom: 9 }, cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, name: { color: COLORS.slate900, fontSize: 14, fontWeight: '800', flex: 1 }, meta: { color: COLORS.slate500, fontSize: 11, marginTop: 4 }, badge: { fontSize: 9, fontWeight: '800', borderRadius: 6, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 4 }, activeBadge: { backgroundColor: COLORS.emeraldSoft, color: COLORS.emerald }, inactiveBadge: { backgroundColor: COLORS.roseSoft, color: COLORS.rose }, editButton: { alignSelf: 'flex-end', marginTop: 6, paddingVertical: 4, paddingHorizontal: 8 }, scopeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 3 }, scopeAction: { color: COLORS.primary, fontSize: 10, fontWeight: '700' }, disabledText: { color: COLORS.slate400 }, permissionRow: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 6, marginTop: 5 }, permissionModule: { color: COLORS.slate900, fontSize: 11, fontWeight: '700' }, permissionActions: { flexDirection: 'row', gap: 5, marginTop: 5 }, permissionPill: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4, backgroundColor: COLORS.surfaceAlt }, permissionPillOn: { backgroundColor: COLORS.primarySoft, borderColor: COLORS.primary }, permissionPillText: { color: COLORS.slate500, fontSize: 9, fontWeight: '700', textTransform: 'capitalize' }, permissionPillTextOn: { color: COLORS.primary }, empty: { color: COLORS.slate500, textAlign: 'center', padding: 20 },
  modalPage: { flex: 1, backgroundColor: COLORS.bg }, modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, backgroundColor: COLORS.surface, borderBottomWidth: 1, borderColor: COLORS.border }, modalTitle: { color: COLORS.slate900, fontSize: 18, fontWeight: '800' }, action: { color: COLORS.primary, fontWeight: '700' }, modalBody: { padding: 16, paddingBottom: 30 }, label: { color: COLORS.slate700, fontSize: 11, fontWeight: '700', marginTop: 9, marginBottom: 4 }, input: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: COLORS.slate900 }, selector: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingBottom: 9, marginTop: 9 }, selectorValue: { color: COLORS.slate900, fontSize: 12 }, matrixCard: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 10, marginTop: 14 }, matrixTitle: { color: COLORS.slate900, fontSize: 13, fontWeight: '800' }, matrixHint: { color: COLORS.slate500, fontSize: 10, lineHeight: 15, marginTop: 4, marginBottom: 5 }, matrixRow: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 8, marginTop: 4 }, matrixLabel: { color: COLORS.slate900, fontSize: 10, fontWeight: '700' }, matrixButtons: { flexDirection: 'row', gap: 5, marginTop: 6 }, matrixButton: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 5, backgroundColor: COLORS.surfaceAlt }, matrixButtonOn: { backgroundColor: COLORS.primarySoft, borderColor: COLORS.primary }, matrixButtonText: { color: COLORS.slate500, fontSize: 9, fontWeight: '700' }, matrixButtonTextOn: { color: COLORS.primary }, dashboardPermRow: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 9, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, dashboardPermLabel: { color: COLORS.slate900, fontSize: 10, fontWeight: '600', flex: 1, paddingRight: 8 }, dashboardPermValue: { fontSize: 10, fontWeight: '800' }, allowed: { color: COLORS.emerald }, denied: { color: COLORS.rose }, disabled: { opacity: 0.6 }, overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007' }, choicePanel: { maxHeight: '75%', backgroundColor: COLORS.surface, borderTopLeftRadius: 15, borderTopRightRadius: 15, padding: 16 }, choiceItem: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: COLORS.border }, choiceText: { color: COLORS.slate900, fontSize: 13, fontWeight: '600' }, cancel: { alignItems: 'center', padding: 12 }
});
