import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { apiFetch } from '../../services/api';
import { COLORS, formatINR } from '../../utils/theme';

export default function AdminOperationsScreen() {
  const [tab, setTab] = useState('LOANS');
  const [loans, setLoans] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPassbook, setSelectedPassbook] = useState(null);
  const [selectedStages, setSelectedStages] = useState(null);
  const [banner, setBanner] = useState(null);

  const loadData = useCallback(async () => {
    try {
      const [loanRows, trfRows] = await Promise.all([
        apiFetch('/loans'),
        apiFetch('/accounts/cash-transfers')
      ]);
      setLoans(Array.isArray(loanRows) ? loanRows.slice(0, 30) : []);
      setTransfers(Array.isArray(trfRows) ? trfRows : []);
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openPassbook = async (loanId) => {
    try {
      const data = await apiFetch(`/loans/${loanId}/passbook`);
      setSelectedPassbook(data);
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    }
  };

  const openStages = async (loanId) => {
    try {
      const data = await apiFetch(`/loans/${loanId}/stages-docs`);
      setSelectedStages(data);
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    }
  };

  const advanceStage = async (loanId, stageKey) => {
    try {
      const res = await apiFetch(`/loans/${loanId}/stages`, {
        method: 'POST',
        body: JSON.stringify({ stageKey, remarks: 'Updated via Mobile Operations' })
      });
      setSelectedStages((prev) => (prev ? { ...prev, stages: res.stages } : prev));
      setBanner({ type: 'ok', text: `Stage advanced to ${stageKey}` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    }
  };

  const decideTransfer = async (trf, decision) => {
    try {
      await apiFetch(`/accounts/cash-transfers/${trf.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision, remarks: `Mobile supervisor ${decision.toLowerCase()}` })
      });
      setBanner({ type: 'ok', text: `Cash transfer ${trf.transfer_no} ${decision}` });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    }
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadData(); }} />}
    >
      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'LOANS' && styles.tabBtnActive]}
          onPress={() => setTab('LOANS')}
        >
          <Text style={[styles.tabText, tab === 'LOANS' && styles.tabTextActive]}>
            Passbook &amp; Stages ({loans.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === 'VAULT' && styles.tabBtnActive]}
          onPress={() => setTab('VAULT')}
        >
          <Text style={[styles.tabText, tab === 'VAULT' && styles.tabTextActive]}>
            Vault Transfers ({transfers.length})
          </Text>
        </TouchableOpacity>
      </View>

      {banner ? (
        <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
          <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} />
      ) : tab === 'LOANS' ? (
        loans.map((loan) => (
          <View key={`op-loan-${loan.id}`} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>
                {loan.loan_no} · {loan.customer_name}
              </Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{loan.stage_status || loan.loan_status}</Text>
              </View>
            </View>
            <Text style={styles.metaText}>
              {loan.interest_basis === 'MONTHLY' ? 'Monthly Interest (Flat)' : loan.installment_frequency} ·
              Prin {formatINR(loan.principal_amount)} · Rem {formatINR(loan.outstanding_principal)}
            </Text>
            <View style={styles.actionRow}>
              <TouchableOpacity style={[styles.actionBtn, styles.btnPrimary]} onPress={() => openPassbook(loan.id)}>
                <Text style={styles.btnText}>Passbook Ledger</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn, styles.btnIndigo]} onPress={() => openStages(loan.id)}>
                <Text style={styles.btnText}>Stages &amp; KYC</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      ) : transfers.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.metaText}>No vault or branch cash transfers recorded.</Text>
        </View>
      ) : (
        transfers.map((trf) => (
          <View key={`trf-${trf.id}`} style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>{trf.transfer_no} · {trf.transfer_type}</Text>
              <Text style={styles.amt}>{formatINR(trf.amount)}</Text>
            </View>
            <Text style={styles.metaText}>
              {trf.from_branch_name || '-'} → {trf.to_branch_name || '-'} · {trf.transfer_date}
            </Text>
            <Text style={styles.metaSub}>
              Status: {trf.approval_status} · By: {trf.created_by_name || '-'}
            </Text>
            {trf.approval_status === 'PENDING' ? (
              <View style={styles.actionRow}>
                <TouchableOpacity style={[styles.actionBtn, styles.btnEmerald]} onPress={() => decideTransfer(trf, 'APPROVED')}>
                  <Text style={styles.btnText}>Approve Transfer</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.actionBtn, styles.btnRose]} onPress={() => decideTransfer(trf, 'REJECTED')}>
                  <Text style={styles.btnText}>Reject</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        ))
      )}

      <Modal visible={Boolean(selectedPassbook)} animationType="slide" onRequestClose={() => setSelectedPassbook(null)}>
        <View style={styles.modalWrap}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Passbook · {selectedPassbook?.loan?.loan_no}</Text>
            <TouchableOpacity onPress={() => setSelectedPassbook(null)}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={styles.metaText}>
              {selectedPassbook?.loan?.customer_name} · {selectedPassbook?.loan?.collection_type_label}
            </Text>
            <Text style={styles.metaSub}>
              Sanctioned {formatINR(selectedPassbook?.loan?.principal_amount)} · Rate {selectedPassbook?.loan?.interest_rate_display}
            </Text>
            {(selectedPassbook?.ledger || []).map((row, idx) => (
              <View key={`pb-${row.receipt_no}-${idx}`} style={styles.ledgerRow}>
                <Text style={styles.ledgerTitle}>{row.collection_date} · {row.receipt_no}</Text>
                <Text style={styles.ledgerMeta}>
                  Prin {formatINR(row.principal_paid)} · Int {formatINR(row.interest_paid)} · Total {formatINR(row.total_paid)} · Bal {formatINR(row.remaining_principal_balance)}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={Boolean(selectedStages)} animationType="slide" onRequestClose={() => setSelectedStages(null)}>
        <View style={styles.modalWrap}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Stages &amp; KYC · {selectedStages?.loan?.loan_no}</Text>
            <TouchableOpacity onPress={() => setSelectedStages(null)}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={styles.sectionHeader}>7-Step Lifecycle Tracker</Text>
            {(selectedStages?.stageSteps || []).map((step) => {
              const reached = (selectedStages?.stages || []).find((s) => s.stage_key === step.key);
              return (
                <View key={`st-${step.key}`} style={styles.stageItem}>
                  <View style={styles.flex1}>
                    <Text style={styles.stageLabel}>{step.label}</Text>
                    <Text style={styles.metaText}>
                      {reached ? `Completed ${reached.created_at}` : 'Pending'}
                    </Text>
                  </View>
                  {!reached ? (
                    <TouchableOpacity
                      style={styles.stageBtn}
                      onPress={() => advanceStage(selectedStages.loan.id, step.key)}
                    >
                      <Text style={styles.stageBtnText}>Mark</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
            <Text style={[styles.sectionHeader, { marginTop: 16 }]}>KYC Document Checklist</Text>
            {(selectedStages?.documents || []).map((doc) => (
              <View key={`doc-${doc.id}`} style={styles.ledgerRow}>
                <Text style={styles.ledgerTitle}>{doc.doc_label}</Text>
                <Text style={styles.ledgerMeta}>Status: {doc.status}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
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
  tabText: { fontSize: 12, fontWeight: '700', color: COLORS.slate700 },
  tabTextActive: { color: COLORS.white },
  banner: { borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  loader: { marginTop: 40 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: COLORS.slate900, flex: 1, paddingRight: 8 },
  amt: { fontSize: 15, fontWeight: '800', color: COLORS.primary },
  badge: { backgroundColor: COLORS.primarySoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeText: { color: COLORS.primary, fontSize: 10, fontWeight: '700' },
  metaText: { fontSize: 11, color: COLORS.slate500, marginTop: 4 },
  metaSub: { fontSize: 11, color: COLORS.slate700, marginTop: 3 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: { flex: 1, borderRadius: 8, paddingVertical: 9, alignItems: 'center' },
  btnPrimary: { backgroundColor: COLORS.primary },
  btnIndigo: { backgroundColor: COLORS.indigo },
  btnEmerald: { backgroundColor: COLORS.emerald },
  btnRose: { backgroundColor: COLORS.rose },
  btnText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  modalWrap: { flex: 1, backgroundColor: COLORS.bg },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border
  },
  modalTitle: { fontSize: 16, fontWeight: '700', color: COLORS.slate900 },
  closeText: { fontSize: 13, fontWeight: '700', color: COLORS.primary },
  modalBody: { padding: 14 },
  sectionHeader: { fontSize: 14, fontWeight: '700', color: COLORS.slate900, marginBottom: 8 },
  ledgerRow: {
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 8
  },
  ledgerTitle: { fontSize: 12, fontWeight: '700', color: COLORS.slate900 },
  ledgerMeta: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  stageItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 8
  },
  stageLabel: { fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  stageBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  stageBtnText: { color: COLORS.white, fontSize: 11, fontWeight: '700' }
});
