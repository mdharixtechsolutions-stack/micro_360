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
import { apiFetch } from '../../services/api';
import { useFocusEffect } from '@react-navigation/native';
import { COLORS, formatINR } from '../../utils/theme';

const REPORT_TYPES = [
  { key: 'demand_vs_collection', label: 'Demand vs Collection' },
  { key: 'loan', label: 'Loan Portfolio' },
  { key: 'group_wise', label: 'Group-wise' },
  { key: 'individual_loan', label: 'Individual Loans' },
  { key: 'collection', label: 'Collections' },
  { key: 'bill_reports', label: 'Bill Receipts' },
  { key: 'principal_outstanding', label: 'Principal O/S' },
  { key: 'interest_outstanding', label: 'Interest O/S' },
  { key: 'par', label: 'PAR Aging' },
  { key: 'total_amount_reports', label: 'Total Amounts' },
  { key: 'doc_reports', label: 'Fees & Documents' },
  { key: 'branch_wise', label: 'Branch-wise' },
  { key: 'staff_wise', label: 'Staff-wise' },
  { key: 'ledger_statements', label: 'Ledger Statements' }
];

export default function AdminReportsScreen() {
  const [reportType, setReportType] = useState('bill_reports');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadReport = useCallback(async () => {
    try {
      setError('');
      const res = await apiFetch(`/reports/${reportType}`);
      setRows(Array.isArray(res) ? res.slice(0, 40) : []);
    } catch (err) {
      setError(err.message);
      setRows([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [reportType]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    loadReport();
  }, [loadReport]));

  const getAmount = (row) => row.paid_amount ?? row.total_collected ?? row.total_demand ?? row.balance_due ?? row.total_outstanding ?? row.outstanding_principal ?? row.accrued_interest_due ?? row.total_interest_outstanding ?? row.overdue_amount ?? row.principal_disbursed ?? row.total_disbursed ?? row.amount ?? row.debit_amount ?? 0;
  const getTitle = (row) => row.customer_name || row.group_name || row.branch_name || row.full_name || row.ledger_name || row.loan_no || row.voucher_no || row.employee_code || 'Report total';
  const getSub = (row) => [row.receipt_no || row.loan_no || row.voucher_no, row.branch_name, row.collection_date || row.loan_date || row.entry_date || row.par_bucket, row.loan_category || row.portfolio_segment || row.role_name, row.loan_status || row.status].filter(Boolean).join(' · ');

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadReport(); }} />}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
        {REPORT_TYPES.map((rt) => (
          <TouchableOpacity
            key={rt.key}
            style={[styles.chip, reportType === rt.key && styles.chipActive]}
            onPress={() => setReportType(rt.key)}
          >
            <Text style={[styles.chipText, reportType === rt.key && styles.chipTextActive]}>{rt.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {error ? (
        <View style={styles.errBox}>
          <Text style={styles.errText}>{error}</Text>
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} />
      ) : rows.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.empty}>No records found for this report.</Text>
        </View>
      ) : (
        rows.map((r, idx) => (
          <View key={`rep-${reportType}-${r.id || r.loan_no || r.receipt_no || idx}`} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.title}>{getTitle(r)}</Text>
              <Text style={styles.amt}>{formatINR(getAmount(r))}</Text>
            </View>
            <Text style={styles.sub}>{getSub(r) || 'CRM report record'}</Text>
            {r.total_disbursed != null || r.principal_amount != null ? <Text style={styles.sub}>Principal {formatINR(r.principal_amount ?? r.total_disbursed)} · Collected {formatINR(r.total_collected ?? r.paid_amount)} · Outstanding {formatINR(r.total_outstanding ?? r.outstanding_principal)}</Text> : null}
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  chipScroll: { marginBottom: 12 },
  chip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginRight: 8
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: COLORS.slate700 },
  chipTextActive: { color: COLORS.white },
  errBox: { backgroundColor: COLORS.roseSoft, padding: 10, borderRadius: 10, marginBottom: 10 },
  errText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  loader: { marginTop: 40 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 8
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 13, fontWeight: '700', color: COLORS.slate900, flex: 1, paddingRight: 8 },
  amt: { fontSize: 14, fontWeight: '800', color: COLORS.primary },
  sub: { fontSize: 11, color: COLORS.slate500, marginTop: 3 },
  empty: { fontSize: 12, color: COLORS.slate500, textAlign: 'center', paddingVertical: 12 }
});
