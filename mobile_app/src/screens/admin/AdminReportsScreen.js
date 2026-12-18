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
import { apiFetch } from '../../services/api';
import { COLORS, formatINR } from '../../utils/theme';

const REPORT_TYPES = [
  { key: 'bill_reports', label: 'Bill Receipts' },
  { key: 'principal_outstanding', label: 'Principal O/S' },
  { key: 'interest_outstanding', label: 'Interest O/S' },
  { key: 'par', label: 'PAR Aging' }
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

  useEffect(() => {
    setLoading(true);
    loadReport();
  }, [loadReport]);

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
              <Text style={styles.title}>{r.customer_name || r.group_name || r.loan_no}</Text>
              <Text style={styles.amt}>
                {formatINR(
                  r.paid_amount ??
                    r.overdue_amount ??
                    r.accrued_interest_due ??
                    r.total_interest_outstanding ??
                    r.outstanding_principal ??
                    r.outstanding_interest ??
                    r.interest_due_now ??
                    0
                )}
              </Text>
            </View>
            <Text style={styles.sub}>
              {r.receipt_no || r.loan_no || '-'} · {r.branch_name || '-'} · {r.collection_date || r.loan_date || r.par_bucket || ''}
            </Text>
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
