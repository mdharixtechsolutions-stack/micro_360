import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  PermissionsAndroid,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { apiFetch } from '../../config/api';
import { useAuth } from '../../context/AuthContext';
import { enqueueOfflineCollection } from '../../services/offlineSyncService';
import { captureAndLogStaffLocation } from '../../services/staffLocationService';
import {
  COLORS,
  computeFlatMonthlyInterest,
  formatINR,
  round2,
  todayISO
} from '../../utils/theme';

const MODES = [
  { key: 'GROUP', label: 'Group' },
  { key: 'WEEKLY', label: 'Weekly' },
  { key: 'DAILY', label: 'Daily' },
  { key: 'MONTHLY', label: 'Monthly EMI' },
  { key: 'MONTHLY_FLAT', label: 'Monthly Int. (Flat)' }
];

export default function AgentCollectionScreen({ route }) {
  const { user, refreshQueueCount, pendingSyncCount, syncAllOffline } = useAuth();
  const [mode, setMode] = useState(route?.params?.mode || 'GROUP');
  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState(route?.params?.groupId || null);
  const [rows, setRows] = useState([]);
  const [amounts, setAmounts] = useState({});
  const [splitInputs, setSplitInputs] = useState({});
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [coords, setCoords] = useState({ lat: null, lng: null });
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState(null);
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    if (route?.params?.mode) setMode(route.params.mode);
    if (route?.params?.groupId) setSelectedGroupId(route.params.groupId);
  }, [route?.params?.mode, route?.params?.groupId]);

  useEffect(() => {
    (async () => {
      if (Platform.OS === 'android') {
        const g = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
        if (g !== PermissionsAndroid.RESULTS.GRANTED) return;
      }
      Geolocation.getCurrentPosition(
        (pos) => setCoords({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
        () => {},
        { enableHighAccuracy: false, timeout: 10000 }
      );
    })();
  }, []);

  const loadSheet = useCallback(async () => {
    setLoading(true);
    setBanner(null);
    try {
      if (mode === 'GROUP') {
        const gList = await apiFetch('/master/groups');
        const list = Array.isArray(gList) ? gList : [];
        setGroups(list);
        const targetId = selectedGroupId || list[0]?.id;
        if (targetId) {
          setSelectedGroupId(targetId);
          const sheet = await apiFetch(`/billing/group-sheet/${targetId}?date=${todayISO()}`);
          const members = Array.isArray(sheet?.members) ? sheet.members : [];
          setRows(members);
          const initAmt = {};
          members.forEach((m) => {
            initAmt[m.loan_id] = m.total_due_now > 0 ? String(m.total_due_now) : '';
          });
          setAmounts(initAmt);
        } else {
          setRows([]);
        }
      } else {
        const sheet = await apiFetch(`/billing/individual-sheet?frequency=${mode}&date=${todayISO()}`);
        const list = Array.isArray(sheet) ? sheet : [];
        setRows(list);
        if (mode === 'MONTHLY_FLAT') {
          const initSplit = {};
          list.forEach((r) => {
            initSplit[r.loan_id] = {
              interestPaid: String(r.interest_due_now || 0),
              principalPaid: '0'
            };
          });
          setSplitInputs(initSplit);
        } else {
          const initAmt = {};
          list.forEach((r) => {
            initAmt[r.loan_id] = r.total_due_now > 0 ? String(r.total_due_now) : '';
          });
          setAmounts(initAmt);
        }
      }
    } catch (err) {
      setBanner({ type: 'err', text: `Unable to load live sheet (${err.message})` });
    } finally {
      setLoading(false);
    }
  }, [mode, selectedGroupId]);

  useEffect(() => {
    loadSheet();
  }, [loadSheet]);

  const handleCollect = async () => {
    const items = [];
    if (mode === 'MONTHLY_FLAT') {
      rows.forEach((r) => {
        const sp = splitInputs[r.loan_id] || {};
        const interestPaid = round2(sp.interestPaid || 0);
        const principalPaid = round2(sp.principalPaid || 0);
        if (interestPaid + principalPaid > 0) {
          items.push({
            loanId: r.loan_id,
            customerName: r.customer_name,
            loanNo: r.loan_no,
            interestPaid,
            principalPaid,
            paidAmount: round2(interestPaid + principalPaid),
            paymentMode
          });
        }
      });
    } else {
      rows.forEach((r) => {
        const amt = round2(amounts[r.loan_id] || 0);
        if (amt > 0) {
          items.push({
            loanId: r.loan_id,
            customerName: r.customer_name,
            loanNo: r.loan_no,
            paidAmount: amt,
            paymentMode
          });
        }
      });
    }

    if (items.length === 0) {
      setBanner({ type: 'err', text: 'Enter at least one positive collection amount.' });
      return;
    }

    const totalCollected = items.reduce((s, i) => round2(s + i.paidAmount), 0);
    const payload = {
      collectionDate: todayISO(),
      paymentMode,
      gpsLat: coords.lat,
      gpsLng: coords.lng,
      gpsCapturedAt: new Date().toISOString(),
      remarks: `Mobile Spot Billing (${mode})`,
      items: items.map((it) => ({
        loanId: it.loanId,
        paidAmount: it.paidAmount,
        interestPaid: it.interestPaid,
        principalPaid: it.principalPaid,
        paymentMode: it.paymentMode,
        requestId: `MOB-${it.loanId}-${Date.now()}`
      }))
    };

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await apiFetch('/billing/collect-batch', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      for (const item of items) {
        try {
          await captureAndLogStaffLocation({ staffId: user?.id, attendanceDate: todayISO(), actionTag: 'Collection', referenceType: 'LOAN', referenceId: item.loanId });
        } catch (_) {}
      }
      setReceiptPreview({
        receiptNo: res.batchReceiptNo || res.receipts?.[0]?.receipt_no || 'POSTED',
        status: res.approvalStatus,
        paymentMode,
        items,
        total: totalCollected
      });
      await loadSheet();
    } catch (err) {
      await enqueueOfflineCollection(
        payload,
        `Spot Collection (${items.length} loans · ${formatINR(totalCollected)})`
      );
      await refreshQueueCount();
      setReceiptPreview({
        receiptNo: `OFF-${Date.now().toString().slice(-6)}`,
        status: 'QUEUED_OFFLINE',
        paymentMode,
        items,
        total: totalCollected
      });
      setBanner({
        type: 'ok',
        text: `Offline mode (${err.message}). Collection saved to AsyncStorage Sync Queue.`
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOfflineNow = async () => {
    setSubmitting(true);
    try {
      const res = await syncAllOffline();
      setBanner({
        type: res.failedCount > 0 ? 'err' : 'ok',
        text: `Synced ${res.syncedCount} offline batch(es). Failed: ${res.failedCount}.`
      });
      await loadSheet();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {pendingSyncCount > 0 ? (
        <View style={styles.syncStrip}>
          <Text style={styles.syncStripText}>{pendingSyncCount} offline batch(es) pending sync</Text>
          <TouchableOpacity onPress={handleSyncOfflineNow} style={styles.syncBtn}>
            <Text style={styles.syncBtnText}>Sync Now</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.modeScroll}>
        {MODES.map((m) => (
          <TouchableOpacity
            key={m.key}
            style={[styles.modeBtn, mode === m.key && styles.modeBtnActive]}
            onPress={() => setMode(m.key)}
          >
            <Text style={[styles.modeText, mode === m.key && styles.modeTextActive]}>{m.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {mode === 'GROUP' && groups.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.modeScroll}>
          {groups.map((g) => (
            <TouchableOpacity
              key={`grp-pick-${g.id}`}
              style={[styles.grpChip, Number(selectedGroupId) === Number(g.id) && styles.grpChipActive]}
              onPress={() => setSelectedGroupId(g.id)}
            >
              <Text
                style={[
                  styles.grpChipText,
                  Number(selectedGroupId) === Number(g.id) && styles.grpChipTextActive
                ]}
              >
                {g.group_name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.payModeRow}>
        {['CASH', 'UPI', 'BANK_TRANSFER'].map((pm) => (
          <TouchableOpacity
            key={pm}
            style={[styles.pmBtn, paymentMode === pm && styles.pmBtnActive]}
            onPress={() => setPaymentMode(pm)}
          >
            <Text style={[styles.pmText, paymentMode === pm && styles.pmTextActive]}>{pm}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {banner ? (
        <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
          <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
        </View>
      ) : null}

      {loading ? (
        <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} />
      ) : rows.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.empty}>No active loans due under {mode}.</Text>
        </View>
      ) : (
        rows.map((row) => {
          if (mode === 'MONTHLY_FLAT') {
            const sp = splitInputs[row.loan_id] || { interestPaid: '0', principalPaid: '0' };
            const prinPaid = Number(sp.principalPaid || 0);
            const newRemPrin = Math.max(0, round2(Number(row.outstanding_principal || 0) - prinPaid));
            const nextMonthFlat = computeFlatMonthlyInterest(
              row.principal_amount,
              row.monthly_interest_rate,
              newRemPrin
            );
            return (
              <View key={`sb-mi-${row.loan_id}`} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.custName}>{row.customer_name}</Text>
                  <Text style={styles.loanTag}>{row.loan_no}</Text>
                </View>
                <Text style={styles.subText}>
                  Orig {formatINR(row.principal_amount)} · Rem {formatINR(row.outstanding_principal)} · Rate {row.monthly_interest_rate}%/mo (Flat)
                </Text>
                <View style={styles.splitRow}>
                  <View style={styles.flex1}>
                    <Text style={styles.label}>Flat Interest Paid</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={sp.interestPaid}
                      onChangeText={(val) =>
                        setSplitInputs((prev) => ({
                          ...prev,
                          [row.loan_id]: { ...(prev[row.loan_id] || {}), interestPaid: val }
                        }))
                      }
                    />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.label}>Part-Principal Paid</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={sp.principalPaid}
                      onChangeText={(val) =>
                        setSplitInputs((prev) => ({
                          ...prev,
                          [row.loan_id]: { ...(prev[row.loan_id] || {}), principalPaid: val }
                        }))
                      }
                    />
                  </View>
                </View>
                <Text style={styles.flatNote}>
                  New Rem. Principal: {formatINR(newRemPrin)} · Next Month Flat Int.: {formatINR(nextMonthFlat)}
                </Text>
              </View>
            );
          }

          return (
            <View key={`sb-row-${row.loan_id}`} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.custName}>{row.customer_name}</Text>
                <Text style={styles.loanTag}>{row.loan_no}</Text>
              </View>
              <Text style={styles.subText}>
                Due Now: {formatINR(row.total_due_now)} · O/S: {formatINR(row.outstanding_balance)}
              </Text>
              <Text style={styles.label}>Collect Amount (INR)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={amounts[row.loan_id] || ''}
                onChangeText={(val) => setAmounts((prev) => ({ ...prev, [row.loan_id]: val }))}
                placeholder="0.00"
                placeholderTextColor={COLORS.slate400}
              />
            </View>
          );
        })
      )}

      {rows.length > 0 ? (
        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.disabled]}
          disabled={submitting}
          onPress={handleCollect}
        >
          {submitting ? (
            <ActivityIndicator color={COLORS.white} />
          ) : (
            <Text style={styles.submitText}>Post Spot Collection &amp; Generate Receipt</Text>
          )}
        </TouchableOpacity>
      ) : null}

      <Modal visible={Boolean(receiptPreview)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.receiptBox}>
            <Text style={styles.receiptBrand}>MICRO360 SPOT RECEIPT (ESC/POS PREVIEW)</Text>
            <Text style={styles.receiptNo}>
              {receiptPreview?.receiptNo} · {receiptPreview?.status}
            </Text>
            <Text style={styles.receiptMeta}>
              Date: {todayISO()} · Mode: {receiptPreview?.paymentMode}
            </Text>
            <View style={styles.receiptDivider} />
            {(receiptPreview?.items || []).map((it) => (
              <View key={`rc-${it.loanId}`} style={styles.receiptLine}>
                <Text style={styles.receiptItem}>{it.customerName} ({it.loanNo})</Text>
                <Text style={styles.receiptAmt}>{formatINR(it.paidAmount)}</Text>
              </View>
            ))}
            <View style={styles.receiptDivider} />
            <View style={styles.receiptLine}>
              <Text style={styles.receiptTotalLabel}>TOTAL COLLECTED</Text>
              <Text style={styles.receiptTotalAmt}>{formatINR(receiptPreview?.total)}</Text>
            </View>
            <TouchableOpacity style={styles.closeReceiptBtn} onPress={() => setReceiptPreview(null)}>
              <Text style={styles.closeReceiptText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 32 },
  syncStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.amberSoft,
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10
  },
  syncStripText: { fontSize: 12, fontWeight: '700', color: COLORS.amber },
  syncBtn: { backgroundColor: COLORS.amber, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  syncBtnText: { color: COLORS.white, fontSize: 11, fontWeight: '700' },
  modeScroll: { marginBottom: 10 },
  modeBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 8,
    marginRight: 8
  },
  modeBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  modeText: { fontSize: 12, fontWeight: '700', color: COLORS.slate700 },
  modeTextActive: { color: COLORS.white },
  grpChip: {
    backgroundColor: COLORS.indigoSoft,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8
  },
  grpChipActive: { backgroundColor: COLORS.indigo },
  grpChipText: { fontSize: 11, fontWeight: '700', color: COLORS.indigo },
  grpChipTextActive: { color: COLORS.white },
  payModeRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  pmBtn: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center'
  },
  pmBtnActive: { backgroundColor: COLORS.emerald, borderColor: COLORS.emerald },
  pmText: { fontSize: 11, fontWeight: '700', color: COLORS.slate700 },
  pmTextActive: { color: COLORS.white },
  banner: { borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  loader: { marginTop: 36 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  custName: { fontSize: 14, fontWeight: '700', color: COLORS.slate900 },
  loanTag: { fontSize: 11, fontWeight: '700', color: COLORS.primary },
  subText: { fontSize: 11, color: COLORS.slate500, marginTop: 3 },
  splitRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  label: { fontSize: 11, fontWeight: '600', color: COLORS.slate700, marginTop: 6, marginBottom: 4 },
  input: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: COLORS.slate900
  },
  flatNote: { fontSize: 11, fontWeight: '600', color: COLORS.indigo, marginTop: 8 },
  empty: { fontSize: 12, color: COLORS.slate500, textAlign: 'center', paddingVertical: 14 },
  submitBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6
  },
  disabled: { opacity: 0.65 },
  submitText: { color: COLORS.white, fontSize: 14, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    padding: 20
  },
  receiptBox: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border
  },
  receiptBrand: { fontSize: 12, fontWeight: '800', color: COLORS.primary, textAlign: 'center' },
  receiptNo: { fontSize: 15, fontWeight: '800', color: COLORS.slate900, textAlign: 'center', marginTop: 4 },
  receiptMeta: { fontSize: 11, color: COLORS.slate500, textAlign: 'center', marginTop: 2 },
  receiptDivider: { borderTopWidth: 1, borderTopColor: COLORS.border, marginVertical: 10 },
  receiptLine: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 3 },
  receiptItem: { fontSize: 12, color: COLORS.slate700, flex: 1 },
  receiptAmt: { fontSize: 12, fontWeight: '700', color: COLORS.slate900 },
  receiptTotalLabel: { fontSize: 13, fontWeight: '800', color: COLORS.slate900 },
  receiptTotalAmt: { fontSize: 15, fontWeight: '800', color: COLORS.emerald },
  closeReceiptBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 14
  },
  closeReceiptText: { color: COLORS.white, fontSize: 13, fontWeight: '700' }
});
