import React, { useCallback, useEffect, useState } from 'react';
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
import { apiFetch } from '../../config/api';
import { COLORS, formatINR, scopeLabel } from '../../utils/theme';

export default function AdminDashboardScreen({ navigation }) {
  const { user } = useAuth();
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

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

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
          <View style={styles.parBadge}>
            <Text style={styles.parBadgeText}>PAR {kpis.parPct ?? 0}%</Text>
          </View>
        </View>
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.switcherRow}>
        <TouchableOpacity
          style={[styles.switchBtn, mode === 'GROUP' && styles.switchBtnActive]}
          onPress={() => setMode('GROUP')}
        >
          <Text style={[styles.switchText, mode === 'GROUP' && styles.switchTextActive]}>
            Group Loans ({grp.activeLoans || 0})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.switchBtn, mode === 'INDIVIDUAL' && styles.switchBtnActive]}
          onPress={() => setMode('INDIVIDUAL')}
        >
          <Text style={[styles.switchText, mode === 'INDIVIDUAL' && styles.switchTextActive]}>
            Individual Loans ({ind.activeLoans || 0})
          </Text>
        </TouchableOpacity>
      </View>

      {mode === 'GROUP' ? (
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary }]}>
            <Text style={styles.kpiLabel}>Active Group Loans</Text>
            <Text style={styles.kpiVal}>{grp.activeLoans || 0}</Text>
            <Text style={styles.kpiHint}>
              {grp.activeGroups || 0} active groups · {grp.totalMembers || 0} members
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.emerald }]}>
            <Text style={styles.kpiLabel}>Today Group Collection</Text>
            <Text style={styles.kpiVal}>{formatINR(grp.todayCollectionTotal)}</Text>
            <Text style={styles.kpiHint}>
              Cash {formatINR(grp.todayCashCollection)} · Bank {formatINR(grp.todayBankCollection)}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.indigo }]}>
            <Text style={styles.kpiLabel}>Outstanding Principal</Text>
            <Text style={styles.kpiVal}>{formatINR(grp.outstandingPrincipal)}</Text>
            <Text style={styles.kpiHint}>Int. Due {formatINR(grp.outstandingInterest)}</Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.amber }]}>
            <Text style={styles.kpiLabel}>Closed Group Loans</Text>
            <Text style={styles.kpiVal}>{grp.closedLoans || 0}</Text>
            <Text style={styles.kpiHint}>Sanctioned {formatINR(grp.activePrincipal)}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.primary }]}>
            <Text style={styles.kpiLabel}>Active Individual</Text>
            <Text style={styles.kpiVal}>{ind.activeLoans || 0}</Text>
            <Text style={styles.kpiHint}>
              D:{ind.activeByFreq?.DAILY || 0} W:{ind.activeByFreq?.WEEKLY || 0} M:{ind.activeByFreq?.MONTHLY || 0}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.emerald }]}>
            <Text style={styles.kpiLabel}>Today Ind. Collection</Text>
            <Text style={styles.kpiVal}>{formatINR(ind.todayCollectionTotal)}</Text>
            <Text style={styles.kpiHint}>
              Cash {formatINR(ind.todayCashCollection)} · Bank {formatINR(ind.todayBankCollection)}
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.indigo }]}>
            <Text style={styles.kpiLabel}>Monthly Interest (Flat)</Text>
            <Text style={styles.kpiVal}>{mi.activeCount || 0} Loans</Text>
            <Text style={styles.kpiHint}>
              Prin {formatINR(mi.remainingPrincipal)} · Due {formatINR(mi.monthlyInterestDue)}/mo
            </Text>
          </View>
          <View style={[styles.kpiCard, { borderTopColor: COLORS.amber }]}>
            <Text style={styles.kpiLabel}>Ind. Outstanding</Text>
            <Text style={styles.kpiVal}>{formatINR(ind.outstandingPrincipal)}</Text>
            <Text style={styles.kpiHint}>Int. Due {formatINR(ind.outstandingInterest)}</Text>
          </View>
        </View>
      )}

      <View style={styles.summaryBar}>
        <Text style={styles.summaryTitle}>Portfolio Intelligence &amp; Liquidity</Text>
        <View style={styles.summaryRow}>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Cash Balance (1001)</Text>
            <Text style={styles.summaryCellVal}>{formatINR(bal.cashBalance)}</Text>
          </View>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Bank Balance (1002)</Text>
            <Text style={styles.summaryCellVal}>{formatINR(bal.bankBalance)}</Text>
          </View>
        </View>
        <View style={styles.summaryRow}>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Collection Efficiency</Text>
            <Text style={styles.summaryCellVal}>{ins.collectionEfficiencyPct ?? 100}%</Text>
          </View>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryCellLabel}>Overdue Loans / Due Today</Text>
            <Text style={styles.summaryCellVal}>
              {ins.overdueLoansCount || 0} / {ins.dueTodayCount || 0}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Quick Supervisor Actions</Text>
          <TouchableOpacity onPress={() => navigation?.navigate('Approvals')}>
            <Text style={styles.linkText}>Open Approvals</Text>
          </TouchableOpacity>
        </View>
        {(data?.riskAlerts || []).length === 0 ? (
          <Text style={styles.empty}>No overdue risk alerts at this moment.</Text>
        ) : (
          (data?.riskAlerts || []).map((alert) => (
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
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.bg },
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
    borderColor: COLORS.border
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
  riskAmt: { fontSize: 13, fontWeight: '800', color: COLORS.rose }
});
