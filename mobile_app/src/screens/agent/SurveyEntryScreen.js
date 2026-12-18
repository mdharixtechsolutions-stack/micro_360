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
import { enqueueOfflineItem } from '../../services/offlineSync';
import { captureAndLogStaffLocation, captureCurrentStaffCoordinates } from '../../services/staffLocationService';
import { COLORS, formatINR, todayISO } from '../../utils/theme';

export default function SurveyEntryScreen() {
  const { user, refreshQueueCount } = useAuth();
  const [customerName, setCustomerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [aadhaarNo, setAadhaarNo] = useState('');
  const [address, setAddress] = useState('');
  const [proposedAmount, setProposedAmount] = useState('30000');
  const [loanPurpose, setLoanPurpose] = useState('Retail / Dairy Business');
  const [surveys, setSurveys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);

  const loadSurveys = useCallback(async () => {
    try {
      const res = await apiFetch('/surveys');
      setSurveys(Array.isArray(res?.rows) ? res.rows.slice(0, 15) : []);
    } catch {
      // keep local state if offline
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadSurveys();
  }, [loadSurveys]);

  const handleSaveSurvey = async () => {
    if (!customerName.trim() || !/^\d{10}$/.test(mobile.trim())) {
      setBanner({ type: 'err', text: 'Customer name and valid 10-digit mobile number are required.' });
      return;
    }
    if (aadhaarNo.trim() && !/^\d{12}$/.test(aadhaarNo.trim())) {
      setBanner({ type: 'err', text: 'Aadhaar must be exactly 12 digits when entered.' });
      return;
    }

    let surveyLocation = null;
    try {
      surveyLocation = await captureCurrentStaffCoordinates();
    } catch (_) {}

    const payload = {
      customerName: customerName.trim(),
      mobile: mobile.trim(),
      aadhaarNo: aadhaarNo.trim(),
      address: address.trim(),
      branchId: user?.branch_id || 1,
      staffId: user?.id,
      surveyDate: todayISO(),
      proposedAmount: Number(proposedAmount || 0),
      loanPurpose: loanPurpose.trim(),
      status: 'VISITED',
      gpsLat: surveyLocation?.latitude ?? null,
      gpsLng: surveyLocation?.longitude ?? null,
      gpsCapturedAt: surveyLocation?.timestamp || '',
      remarks: 'Mobile App Field Survey'
    };

    setSaving(true);
    setBanner(null);
    try {
      const created = await apiFetch('/surveys', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      try {
        await captureAndLogStaffLocation({ staffId: user?.id, attendanceDate: todayISO(), actionTag: 'Survey', referenceType: 'SURVEY', referenceId: created.id });
      } catch (_) {}
      setBanner({ type: 'ok', text: `Survey ${created.survey_code} saved on server.` });
      setCustomerName('');
      setMobile('');
      setAadhaarNo('');
      setAddress('');
      await loadSurveys();
    } catch (err) {
      await enqueueOfflineItem({
        type: 'FIELD_SURVEY',
        title: `Survey: ${customerName.trim()} (${mobile.trim()})`,
        endpoint: '/surveys',
        method: 'POST',
        payload
      });
      await refreshQueueCount();
      setBanner({ type: 'ok', text: `Offline mode (${err.message}). Survey saved to Sync Queue.` });
      setCustomerName('');
      setMobile('');
      setAadhaarNo('');
      setAddress('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadSurveys(); }} />}
    >
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>New Field Prospect Survey</Text>
        {banner ? (
          <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
            <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
          </View>
        ) : null}

        <Text style={styles.label}>Applicant Name *</Text>
        <TextInput style={styles.input} value={customerName} onChangeText={setCustomerName} placeholder="Full Name" />

        <Text style={styles.label}>10-Digit Mobile *</Text>
        <TextInput style={styles.input} value={mobile} onChangeText={setMobile} keyboardType="number-pad" maxLength={10} />

        <Text style={styles.label}>12-Digit Aadhaar (Optional)</Text>
        <TextInput style={styles.input} value={aadhaarNo} onChangeText={setAadhaarNo} keyboardType="number-pad" maxLength={12} />

        <Text style={styles.label}>Proposed Loan Amount (INR)</Text>
        <TextInput style={styles.input} value={proposedAmount} onChangeText={setProposedAmount} keyboardType="numeric" />

        <Text style={styles.label}>Loan Purpose</Text>
        <TextInput style={styles.input} value={loanPurpose} onChangeText={setLoanPurpose} />

        <Text style={styles.label}>Address / Village</Text>
        <TextInput style={styles.input} value={address} onChangeText={setAddress} />

        <TouchableOpacity style={styles.submitBtn} disabled={saving} onPress={handleSaveSurvey}>
          {saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.submitText}>Submit Field Survey</Text>}
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Recent Field Surveys</Text>
        {loading ? (
          <ActivityIndicator style={styles.loader} color={COLORS.primary} />
        ) : surveys.length === 0 ? (
          <Text style={styles.empty}>No recent surveys available.</Text>
        ) : (
          surveys.map((s) => (
            <View key={`srv-${s.id}`} style={styles.rowItem}>
              <View style={styles.flex1}>
                <Text style={styles.rowTitle}>{s.survey_code} · {s.customer_name}</Text>
                <Text style={styles.rowSub}>{s.mobile} · {s.loan_purpose || '-'}</Text>
              </View>
              <Text style={styles.rowAmt}>{formatINR(s.proposed_amount)}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 30 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: COLORS.slate900, marginBottom: 6 },
  banner: { borderRadius: 10, padding: 10, marginVertical: 8 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  label: { fontSize: 11, fontWeight: '600', color: COLORS.slate700, marginTop: 8, marginBottom: 4 },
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
  submitBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 14
  },
  submitText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  loader: { marginVertical: 16 },
  empty: { fontSize: 12, color: COLORS.slate500, marginTop: 8 },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 10,
    marginTop: 6
  },
  flex1: { flex: 1 },
  rowTitle: { fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  rowSub: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  rowAmt: { fontSize: 13, fontWeight: '800', color: COLORS.primary }
});
