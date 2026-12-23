import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { useFocusEffect } from '@react-navigation/native';
import { apiFetch } from '../../config/api';
import { COLORS, formatINR, scopeLabel } from '../../utils/theme';

export default function AdminDashboardScreen({ navigation }) {
  const { user, dashboardPermissions = {}, screenPermissions = {} } = useAuth();
  const [mode, setMode] = useState('GROUP');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      setError('');
      const res = await apiFetch('/dashboard');
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    loadDashboard();
  }, [loadDashboard]));

  if (loading && !data) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  const grp = data?.group || {};
  const ind = data?.individual || {};
  const mi = ind?.monthlyInterest || {};
  const kpis = data?.kpis || {};
  const bal = data?.balances || {};
  const ins = data?.insights || {};
  const riskAlerts = data?.riskAlerts || [];
  const branchPerformance = data?.branchPerformance || [];
  const agentSummary = data?.agentSummary || [];
  const activeWidgetPermissions = data?.dashboardPermissions || dashboardPermissions;
  const hasScreenMatrix = Object.keys(screenPermissions).length > 0;
  const dashboardScreenAllowed = user?.role_code === 'SUPER_ADMIN' || (data?.dashboardAccess !== false && (!hasScreenMatrix || Boolean(screenPermissions.dashboard?.access)));
  const canViewWidget = (key) => dashboardScreenAllowed && activeWidgetPermissions[key] !== false;
  const canAccessScreen = (key) => user?.role_code === 'SUPER_ADMIN' || !hasScreenMatrix || Boolean(screenPermissions[key]?.access);
  const groupDashboardAvailable = ['group_active_loans', 'group_closed_loans', 'group_total_members', 'group_total_groups', 'group_active_groups', 'group_today_collection', 'group_outstanding'].some(canViewWidget);
  const individualDashboardAvailable = ['individual_active_loans', 'individual_closed_loans', 'individual_total_customers', 'individual_today_collection', 'individual_monthly_interest', 'individual_outstanding'].some(canViewWidget);
  const displayMode = mode === 'GROUP' && !groupDashboardAvailable && individualDashboardAvailable ? 'INDIVIDUAL' : mode;

  if (!dashboardScreenAllowed) {
    return <View style={[styles.center, styles.deniedWrap]}><Text style={styles.deniedTitle}>Dashboard access is disabled</Text><Text style={styles.kpiHint}>Please contact your Super Admin for access.</Text></View>;
  }

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadDashboard(); }} />}
    >
      <View style={styles.headerBanner}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.headerTitle}>Executive Portfolio</Text>
            <Text style={styles.headerSub}>
              {user?.full_name} · Scope: {scopeLabel(data?.dataScope || user?.data_scope)}
            </Text>
          </View>
          {canViewWidget('portfolio_intelligence') ? <View style={styles.parBadge}>
            <Text style={styles.parBadgeText}>PAR {kpis.parPct ?? 0}%</Text>
          </View> : null}
        </View>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.switcherRow}>
        {groupDashboardAvailable ? (
        <TouchableOpacity
          style={[styles.switchBtn, mode === 'GROUP' && styles.switchBtnActive]}
          onPress={() => setMode('GROUP')}
        >
          <Text style={[styles.switchText, displayMode === 'GROUP' && styles.switchTextActive]}>
            Group Loans ({grp.activeLoans || 0})
          </Text>
        </TouchableOpacity>
        ) : null}
        {individualDashboardAvailable ? (
        <TouchableOpacity
          style={[styles.switchBtn, mode === 'INDIVIDUAL' && styles.switchBtnActive]}
          onPress={() => setMode('INDIVIDUAL')}
        >
          <Text style={[styles.switchText, displayMode === 'INDIVIDUAL' && styles.switchTextActive]}>
            Individual Loans ({ind.activeLoans || 0})
          </Text>
        </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.quickActions}>
        {canAccessScreen(displayMode === 'GROUP' ? 'entry.group_loan' : 'entry.individual_loan') ? <TouchableOpacity style={styles.secondaryAction} onPress={() => navigation?.navigate('Loan Entry', { category: displayMode })}>
          <Text style={styles.secondaryActionText}>＋ {mode === 'GROUP' ? 'Group' : 'Individual'} Loan</Text>
        </TouchableOpacity> : null}
        {canAccessScreen('billing.emi_collection') ? <TouchableOpacity style={styles.primaryAction} onPress={() => navigation?.navigate('Billing')}>
          <Text style={styles.primaryActionText}>Collect EMI</Text>
        </TouchableOpacity> : null}
      </View>

      {displayMode === 'GROUP' ? (
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary, display: canViewWidget('group_active_loans') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Active Group Loans</Text>
            <Text style={styles.kpiVal}>{grp.activeLoans || 0}</Text>
            <Text style={styles.kpiHint}>
              {grp.activeGroups || 0} active groups · {grp.totalMembers || 0} members
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.slate500, display: canViewWidget('group_closed_loans') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Closed Group Loans</Text>
            <Text style={styles.kpiVal}>{grp.closedLoans || 0}</Text>
            <Text style={styles.kpiHint}>Settled and completed group loans</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary, display: canViewWidget('group_total_members') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Total Members</Text>
            <Text style={styles.kpiVal}>{grp.totalMembers || 0}</Text>
            <Text style={styles.kpiHint}>Active JLG / SHG borrowers</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.indigo, display: canViewWidget('group_total_groups') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Total Groups</Text>
            <Text style={styles.kpiVal}>{grp.totalGroups || 0}</Text>
            <Text style={styles.kpiHint}>All registered lending groups</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.emerald, display: canViewWidget('group_active_groups') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Active Groups</Text>
            <Text style={styles.kpiVal}>{grp.activeGroups || 0}</Text>
            <Text style={styles.kpiHint}>Currently operational groups</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.emerald, display: canViewWidget('group_today_collection') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Today Group Collection</Text>
            <Text style={styles.kpiVal}>{formatINR(grp.todayCollectionTotal)}</Text>
            <Text style={styles.kpiHint}>
              Cash {formatINR(grp.todayCashCollection)} · Bank {formatINR(grp.todayBankCollection)}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.amber, display: canViewWidget('group_outstanding') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Outstanding (Principal / Interest)</Text>
            <Text style={styles.kpiVal}>{formatINR((grp.outstandingPrincipal || 0) + (grp.outstandingInterest || 0))}</Text>
            <Text style={styles.kpiHint}>Principal {formatINR(grp.outstandingPrincipal)} · Interest {formatINR(grp.outstandingInterest)}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary, display: canViewWidget('individual_active_loans') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Active Individual Loans</Text>
            <Text style={styles.kpiVal}>{ind.activeLoans || 0} · {formatINR(ind.activePrincipal)}</Text>
            <Text style={styles.kpiHint}>
              D:{ind.activeByFreq?.DAILY || 0} W:{ind.activeByFreq?.WEEKLY || 0} M:{ind.activeByFreq?.MONTHLY || 0}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.slate500, display: canViewWidget('individual_closed_loans') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Closed Individual Loans</Text>
            <Text style={styles.kpiVal}>{ind.closedLoans || 0}</Text>
            <Text style={styles.kpiHint}>Completed individual loans</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary, display: canViewWidget('individual_total_customers') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Total Customers</Text>
            <Text style={styles.kpiVal}>{ind.totalCustomers || 0}</Text>
            <Text style={styles.kpiHint}>Active individual directory</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.emerald, display: canViewWidget('individual_today_collection') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Today Ind. Collection</Text>
            <Text style={styles.kpiVal}>{formatINR(ind.todayCollectionTotal)}</Text>
            <Text style={styles.kpiHint}>
              Cash {formatINR(ind.todayCashCollection)} · Bank {formatINR(ind.todayBankCollection)}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.indigo, display: canViewWidget('individual_monthly_interest') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Monthly Interest (Flat)</Text>
            <Text style={styles.kpiVal}>{mi.activeCount || 0} Loans</Text>
            <Text style={styles.kpiHint}>
              Prin {formatINR(mi.remainingPrincipal)} · Due {formatINR(mi.monthlyInterestDue)}/mo
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.amber, display: canViewWidget('individual_outstanding') ? 'flex' : 'none' }]}>
            <Text style={styles.kpiLabel}>Outstanding (Principal / Interest)</Text>
            <Text style={styles.kpiVal}>{formatINR((ind.outstandingPrincipal || 0) + (ind.outstandingInterest || 0))}</Text>
            <Text style={styles.kpiHint}>Principal {formatINR(ind.outstandingPrincipal)} · Interest {formatINR(ind.outstandingInterest)}</Text>
          </View>
        </View>
      )}

      {canViewWidget('portfolio_intelligence') ? <View style={styles.intelligenceBar}>
        <Text style={styles.intelligenceTitle}>Portfolio Intelligence</Text>
        <Text style={styles.intelligenceText}>
          Collection efficiency <Text style={styles.goodText}>{ins.collectionEfficiencyPct ?? 100}%</Text>
          {' · '}PAR <Text style={Number(kpis.parPct || 0) > 5 ? styles.alertText : styles.goodText}>{kpis.parPct ?? 0}%</Text>
          {' · '}{ins.dueTodayCount || 0} installments due today
          {' · '}<Text style={styles.alertText}>{ins.overdueLoansCount || 0} overdue</Text>
        </Text>
        <View style={styles.intelligenceActions}>
          <TouchableOpacity style={styles.smallAction} onPress={() => navigation?.navigate('Reports')}><Text style={styles.smallActionText}>PAR Risk Report</Text></TouchableOpacity>
          <TouchableOpacity style={styles.smallAction} onPress={() => navigation?.navigate('Reports')}><Text style={styles.smallActionText}>Today Dues ({ins.dueTodayCount || 0})</Text></TouchableOpacity>
        </View>
      </View> : null}

      {canViewWidget('cash_balance') || canViewWidget('bank_balance') ? <View style={styles.summaryBar}>
        <Text style={styles.summaryTitle}>Cash and Bank Balances</Text>
        <View style={styles.summaryRow}>
          {canViewWidget('cash_balance') ? <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Cash Balance (1001)</Text>
            <Text style={styles.summaryCellVal}>{formatINR(bal.cashBalance)}</Text>
          </View> : null}
          {canViewWidget('bank_balance') ? <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Bank Balance (1002)</Text>
            <Text style={styles.summaryCellVal}>{formatINR(bal.bankBalance)}</Text>
          </View> : null}
        </View>
      </View> : null}

      {canViewWidget('risk_alerts') ? <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Collection Risk Alerts (Overdue Accounts)</Text>
          <TouchableOpacity onPress={() => navigation?.navigate('Approvals')}>
            <Text style={styles.linkText}>Open Approvals</Text>
          </TouchableOpacity>
        </View>
        {riskAlerts.length === 0 ? (
          <Text style={styles.empty}>No overdue risk alerts at this moment.</Text>
        ) : (
          riskAlerts.map((alert) => (
            <View key={`risk-${alert.loan_id}`} style={styles.riskRow}>
              <View style={styles.flex1}>
                <Text style={styles.riskName}>{alert.customer_name}</Text>
                <Text style={styles.riskMeta}>
                  {alert.loan_no} · {alert.group_name} · {alert.max_dpd} DPD
                </Text>
              </View>
              <Text style={styles.riskAmt}>{formatINR(alert.overdue_amount)}</Text>
            </View>
          ))
        )}
      </View> : null}

      {canViewWidget('agent_summary') ? <View style={styles.card}>
        <Text style={styles.sectionTitle}>Agent Collection Summary</Text>
        {agentSummary.length === 0 ? (
          <Text style={styles.empty}>No active staff records.</Text>
        ) : agentSummary.map((agent) => (
          <View key={`agent-${agent.id}`} style={styles.dataRow}>
            <View style={styles.flex1}>
              <Text style={styles.riskName}>{agent.full_name}</Text>
              <Text style={styles.riskMeta}>{agent.role_name} · {agent.employee_code}</Text>
            </View>
            <View style={styles.amountColumn}>
              <Text style={styles.collectedAmount}>{formatINR(agent.today_collected)}</Text>
              <Text style={styles.riskMeta}>Total: {formatINR(agent.total_collected)}</Text>
            </View>
          </View>
        ))}
      </View> : null}

      {canViewWidget('branch_performance') ? <View style={styles.card}>
        <Text style={styles.sectionTitle}>Live Branch Performance</Text>
        {branchPerformance.length === 0 ? (
          <Text style={styles.empty}>No branch portfolio records available yet.</Text>
        ) : branchPerformance.map((branch) => (
          <View key={`branch-${branch.id}`} style={styles.branchRow}>
            <Text style={[styles.riskName, styles.flex1]}>{branch.branch_name}</Text>
            <View style={styles.branchMetrics}>
              <Text style={styles.riskMeta}>{branch.active_loans || 0} active loans</Text>
              <Text style={styles.riskMeta}>Disbursed {formatINR(branch.disbursed)}</Text>
              <Text style={styles.collectedAmount}>Collected {formatINR(branch.collected)}</Text>
            </View>
          </View>
        ))}
      </View> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.bg },
  deniedWrap: { padding: 24 },
  deniedTitle: { color: COLORS.slate900, fontSize: 17, fontWeight: '800', marginBottom: 6 },
  headerBanner: {
    backgroundColor: COLORS.primaryDark,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  headerTitle: { color: COLORS.white, fontSize: 18, fontWeight: '800' },
  headerSub: { color: '#DBEAFE', fontSize: 12, marginTop: 2 },
  parBadge: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8
  },
  parBadgeText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  errorBox: { backgroundColor: COLORS.roseSoft, borderRadius: 10, padding: 10, marginBottom: 10 },
  errorText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  switcherRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  switchBtn: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center'
  },
  switchBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  switchText: { fontSize: 12, fontWeight: '700', color: COLORS.slate700 },
  switchTextActive: { color: COLORS.white },
  quickActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginBottom: 12 },
  secondaryAction: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12 },
  secondaryActionText: { color: COLORS.slate700, fontSize: 12, fontWeight: '700' },
  primaryAction: { backgroundColor: COLORS.primary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 16 },
  primaryActionText: { color: COLORS.white, fontSize: 12, fontWeight: '800' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  kpiCard: {
    width: '48.5%',
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderTopWidth: 3
  },
  kpiLabel: { fontSize: 11, fontWeight: '600', color: COLORS.slate500 },
  kpiVal: { fontSize: 17, fontWeight: '800', color: COLORS.slate900, marginTop: 4 },
  kpiHint: { fontSize: 10, color: COLORS.slate500, marginTop: 4 },
  intelligenceBar: { backgroundColor: COLORS.indigoSoft, borderWidth: 1, borderColor: '#C7D2FE', borderRadius: 13, padding: 13, marginBottom: 12 },
  intelligenceTitle: { color: COLORS.slate900, fontSize: 13, fontWeight: '800' },
  intelligenceText: { color: COLORS.slate700, fontSize: 11, lineHeight: 18, marginTop: 4 },
  goodText: { color: COLORS.emerald, fontWeight: '800' },
  alertText: { color: COLORS.amber, fontWeight: '800' },
  intelligenceActions: { flexDirection: 'row', gap: 7, marginTop: 8 },
  smallAction: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7 },
  smallActionText: { color: COLORS.primary, fontSize: 10, fontWeight: '700' },
  summaryBar: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  summaryTitle: { fontSize: 13, fontWeight: '700', color: COLORS.slate900, marginBottom: 8 },
  summaryRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  summaryCell: {
    flex: 1,
    backgroundColor: COLORS.surfaceAlt,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border
  },
  summaryCellLabel: { fontSize: 10, color: COLORS.slate500, fontWeight: '600' },
  summaryCellVal: { fontSize: 14, fontWeight: '800', color: COLORS.slate900, marginTop: 3 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: COLORS.slate900 },
  linkText: { fontSize: 12, fontWeight: '700', color: COLORS.primary },
  empty: { fontSize: 12, color: COLORS.slate500, marginTop: 10 },
  riskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 10,
    marginTop: 6
  },
  riskName: { fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  riskMeta: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  riskAmt: { fontSize: 13, fontWeight: '800', color: COLORS.rose },
  dataRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 10, marginTop: 6 },
  amountColumn: { alignItems: 'flex-end', marginLeft: 8 },
  collectedAmount: { fontSize: 13, fontWeight: '800', color: COLORS.emerald },
  branchRow: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 10, marginTop: 6 },
  branchMetrics: { alignItems: 'flex-end', marginLeft: 8 }
});
