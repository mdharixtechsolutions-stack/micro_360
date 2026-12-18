import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../services/api';
import { COLORS, formatINR, round2, todayISO } from '../../utils/theme';

const DENOMS = [
  { key: 'd500', label: '₹500 Notes', value: 500 },
  { key: 'd200', label: '₹200 Notes', value: 200 },
  { key: 'd100', label: '₹100 Notes', value: 100 },
  { key: 'd50', label: '₹50 Notes', value: 50 },
  { key: 'd20', label: '₹20 Notes', value: 20 },
  { key: 'd10', label: '₹10 Notes', value: 10 }
];

export default function CashHandoverTallyScreen() {
  const { user } = useAuth();
  const [counts, setCounts] = useState({ d500: '0', d200: '0', d100: '0', d50: '0', d20: '0', d10: '0', coins: '0' });
  const [remarks, setRemarks] = useState('');
  const [systemCash, setSystemCash] = useState(0);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);

  const loadTally = useCallback(async () => {
    try {
      const res = await apiFetch('/accounts/cash-denominations');
      setSystemCash(Number(res?.systemCashBalance || 0));
      setHistory(Array.isArray(res?.history) ? res.history : []);
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadTally();
  }, [loadTally]);

  const physicalTotal = round2(
    DENOMS.reduce((sum, d) => sum + Math.max(0, Math.floor(Number(counts[d.key] || 0))) * d.value, 0) +
      Math.max(0, Number(counts.coins || 0))
  );
  const variance = round2(physicalTotal - systemCash);
  const status = Math.abs(variance) < 0.01 ? 'MATCHED' : variance > 0 ? 'EXCESS' : 'SHORTAGE';

  const handleSubmit = async () => {
    setSaving(true);
    setBanner(null);
    try {
      const saved = await apiFetch('/accounts/cash-denominations', {
        method: 'POST',
        body: JSON.stringify({
          tallyDate: todayISO(),
          branchId: user?.branch_id || undefined,
          d500: Number(counts.d500 || 0),
          d200: Number(counts.d200 || 0),
          d100: Number(counts.d100 || 0),
          d50: Number(counts.d50 || 0),
          d20: Number(counts.d20 || 0),
          d10: Number(counts.d10 || 0),
          coins: Number(counts.coins || 0),
          remarks
        })
      });
      setBanner({
        type: 'ok',
        text: `EOD Tally saved (${saved.status}: Physical ${formatINR(saved.physical_total)} vs System ${formatINR(saved.system_cash_balance)})`
      });
      setRemarks('');
      await loadTally();
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadTally(); }} />}
    >
      <View style={styles.summaryCard}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.sumLabel}>System Cash Balance (1001)</Text>
            <Text style={styles.sumVal}>{formatINR(systemCash)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.sumLabel}>Physical Counted</Text>
            <Text style={styles.sumVal}>{formatINR(physicalTotal)}</Text>
          </View>
        </View>
        <View
          style={[
            styles.statusBanner,
            status === 'MATCHED' ? styles.bannerOk : status === 'EXCESS' ? styles.bannerAmber : styles.bannerErr
          ]}
        >
          <Text
            style={[
              styles.statusText,
              status === 'MATCHED' ? styles.bannerOkText : status === 'EXCESS' ? styles.amberText : styles.bannerErrText
            ]}
          >
            {status} · Variance: {formatINR(variance)}
          </Text>
        </View>
      </View>

      {banner ? (
        <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
          <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Physical Cash Denominations</Text>
        {DENOMS.map((d) => (
          <View key={d.key} style={styles.denomRow}>
            <Text style={styles.denomLabel}>{d.label}</Text>
            <TextInput
              style={styles.denomInput}
              keyboardType="number-pad"
              value={counts[d.key]}
              onChangeText={(val) => setCounts((prev) => ({ ...prev, [d.key]: val }))}
            />
            <Text style={styles.denomTotal}>
              {formatINR(Math.max(0, Math.floor(Number(counts[d.key] || 0))) * d.value)}
            </Text>
          </View>
        ))}

        <View style={styles.denomRow}>
          <Text style={styles.denomLabel}>Coins (INR)</Text>
          <TextInput
            style={styles.denomInput}
            keyboardType="numeric"
            value={counts.coins}
            onChangeText={(val) => setCounts((prev) => ({ ...prev, coins: val }))}
          />
          <Text style={styles.denomTotal}>{formatINR(Math.max(0, Number(counts.coins || 0)))}</Text>
        </View>

        <TextInput
          style={styles.remarksInput}
          value={remarks}
          onChangeText={setRemarks}
          placeholder="Cash handover / vault seal note"
          placeholderTextColor={COLORS.slate400}
        />

        <TouchableOpacity style={styles.submitBtn} disabled={saving} onPress={handleSubmit}>
          {saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.submitText}>Save EOD Cash Tally</Text>}
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Recent Tally Logs</Text>
        {loading ? (
          <ActivityIndicator style={styles.loader} color={COLORS.primary} />
        ) : history.length === 0 ? (
          <Text style={styles.empty}>No denomination tallies recorded yet.</Text>
        ) : (
          history.slice(0, 8).map((h) => (
            <View key={`cd-${h.id}`} style={styles.histRow}>
              <View style={styles.flex1}>
                <Text style={styles.histTitle}>{h.tally_date} · {h.branch_name || 'Branch'}</Text>
                <Text style={styles.histSub}>
                  Physical {formatINR(h.physical_total)} vs System {formatINR(h.system_cash_balance)}
                </Text>
              </View>
              <Text style={styles.histStatus}>{h.status}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 32 },
  summaryCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  sumLabel: { fontSize: 11, fontWeight: '600', color: COLORS.slate500 },
  sumVal: { fontSize: 17, fontWeight: '800', color: COLORS.slate900, marginTop: 3 },
  statusBanner: { borderRadius: 10, padding: 10, marginTop: 12, alignItems: 'center' },
  statusText: { fontSize: 13, fontWeight: '800' },
  banner: { borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerAmber: { backgroundColor: COLORS.amberSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '700' },
  amberText: { color: COLORS.amber, fontSize: 12, fontWeight: '700' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '700' },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: COLORS.slate900, marginBottom: 8 },
  denomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border
  },
  denomLabel: { width: 105, fontSize: 13, fontWeight: '600', color: COLORS.slate700 },
  denomInput: {
    width: 72,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    textAlign: 'center',
    fontSize: 13,
    color: COLORS.slate900
  },
  denomTotal: { flex: 1, textAlign: 'right', fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  remarksInput: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 12,
    fontSize: 13,
    color: COLORS.slate900
  },
  submitBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12
  },
  submitText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  loader: { marginVertical: 16 },
  empty: { fontSize: 12, color: COLORS.slate500 },
  histRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 9,
    marginTop: 6
  },
  histTitle: { fontSize: 12, fontWeight: '700', color: COLORS.slate900 },
  histSub: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  histStatus: { fontSize: 11, fontWeight: '800', color: COLORS.primary }
});
