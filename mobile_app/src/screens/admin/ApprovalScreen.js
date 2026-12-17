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
import { apiFetch } from '../../config/api';
import { COLORS, formatINR } from '../../utils/theme';

export default function ApprovalScreen() {
  const [summary, setSummary] = useState(null);
  const [tab, setTab] = useState('GROUP');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [banner, setBanner] = useState(null);

  const loadApprovals = useCallback(async () => {
    try {
      const data = await apiFetch('/approvals/summary');
      setSummary(data);
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  const handleLoanDecision = async (loan, decision) => {
    setBusyId(`loan-${loan.id}`);
    setBanner(null);
    try {
      await apiFetch(`/loans/${loan.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          disbursementMode: 'CASH',
          remarks: `Mobile supervisor ${decision.toLowerCase()}`
        })
      });
      setBanner({ type: 'ok', text: `Loan ${loan.loan_no} marked ${decision}` });
      await loadApprovals();
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setBusyId('');
    }
  };

  const handleCollectionDecision = async (col, decision) => {
    setBusyId(`col-${col.id}`);
    setBanner(null);
    try {
      await apiFetch(`/approvals/collections/${col.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          remarks: `Mobile supervisor ${decision.toLowerCase()}`
        })
      });
      setBanner({ type: 'ok', text: `Receipt ${col.receipt_no} marked ${decision}` });
      await loadApprovals();
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setBusyId('');
    }
  };

  const counts = summary?.counts || { groupLoans: 0, individualLoans: 0, collections: 0 };
  const activeList =
    tab === 'GROUP'
      ? summary?.groupLoans || []
      : tab === 'INDIVIDUAL'
        ? summary?.individualLoans || []
        : summary?.collections || [];

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadApprovals();
          }}
        />
      }
    >
      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'GROUP' && styles.tabBtnActive]}
          onPress={() => setTab('GROUP')}
        >
          <Text style={[styles.tabText, tab === 'GROUP' && styles.tabTextActive]}>
            Group ({counts.groupLoans})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'INDIVIDUAL' && styles.tabBtnActive]}
          onPress={() => setTab('INDIVIDUAL')}
        >
          <Text style={[styles.tabText, tab === 'INDIVIDUAL' && styles.tabTextActive]}>
            Individual ({counts.individualLoans})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'COLLECTIONS' && styles.tabBtnActive]}
          onPress={() => setTab('COLLECTIONS')}
        >
          <Text style={[styles.tabText, tab === 'COLLECTIONS' && styles.tabTextActive]}>
            Collections ({counts.collections})
          </Text>
        </TouchableOpacity>
      </View>

      {banner ? (
        <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
          <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
        </View>
      ) : null}

      {loading && !summary ? (
        <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} />
      ) : activeList.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>No pending {tab.toLowerCase()} approvals.</Text>
        </View>
      ) : (
        activeList.map((item) => {
          const isCol = tab === 'COLLECTIONS';
          const key = isCol ? `col-${item.id}` : `loan-${item.id}`;
          const isBusy = busyId === key;
          return (
            <View key={key} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>
                  {isCol ? item.receipt_no : item.loan_no} · {item.customer_name}
                </Text>
                <Text style={styles.amtText}>
                  {formatINR(isCol ? item.paid_amount : item.principal_amount)}
                </Text>
              </View>
              <Text style={styles.metaText}>
                {item.branch_name || 'Branch'} · {item.group_name || item.loan_category} · Staff: {item.staff_name || '-'}
              </Text>
              {isCol ? (
                <Text style={styles.metaSub}>
                  Prin {formatINR(item.principal_amount)} · Int {formatINR(item.interest_amount)} · Mode {item.payment_mode}
                </Text>
              ) : (
                <Text style={styles.metaSub}>
                  {item.scheme_name} · Tenure {item.tenure} ({item.installment_frequency})
                </Text>
              )}

              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.approveBtn]}
                  disabled={isBusy}
                  onPress={() =>
                    isCol ? handleCollectionDecision(item, 'APPROVED') : handleLoanDecision(item, 'APPROVED')
                  }
                >
                  <Text style={styles.actionText}>{isBusy ? 'Processing...' : 'Approve'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.rejectBtn]}
                  disabled={isBusy}
                  onPress={() =>
                    isCol ? handleCollectionDecision(item, 'REJECTED') : handleLoanDecision(item, 'REJECTED')
                  }
                >
                  <Text style={styles.actionText}>Reject</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  tabBtn: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center'
  },
  tabBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontSize: 11, fontWeight: '700', color: COLORS.slate700 },
  tabTextActive: { color: COLORS.white },
  banner: { borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  loader: { marginTop: 40 },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border
  },
  emptyText: { color: COLORS.slate500, fontSize: 13 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 14, fontWeight: '700', color: COLORS.slate900, flex: 1, paddingRight: 8 },
  amtText: { fontSize: 15, fontWeight: '800', color: COLORS.primary },
  metaText: { fontSize: 11, color: COLORS.slate500, marginTop: 4 },
  metaSub: { fontSize: 11, color: COLORS.slate700, marginTop: 3 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  actionBtn: { flex: 1, borderRadius: 9, paddingVertical: 10, alignItems: 'center' },
  approveBtn: { backgroundColor: COLORS.emerald },
  rejectBtn: { backgroundColor: COLORS.rose },
  actionText: { color: COLORS.white, fontSize: 12, fontWeight: '700' }
});
