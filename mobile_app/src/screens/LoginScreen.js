import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import {
  CLOUD_SERVER_URL,
  DEFAULT_SERVER_URL,
  LOCAL_EMULATOR_SERVER_URL,
  LOCAL_HOST_SERVER_URL,
  PACKAGE_ID,
  getServerUrl,
  setApiBaseUrl
} from '../config/api';
import { useAuth } from '../context/AuthContext';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { COLORS } from '../utils/theme';

export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState('');
  const [branchPickerOpen, setBranchPickerOpen] = useState(false);
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [branchesError, setBranchesError] = useState('');

  useEffect(() => {
    getServerUrl().then((u) => {
      if (u) setServerUrl(u);
    }).finally(async () => {
      try {
        const rows = await apiFetch('/auth/branches');
        const activeBranches = Array.isArray(rows) ? rows : [];
        setBranches(activeBranches);
        setBranchId(activeBranches[0]?.id ? String(activeBranches[0].id) : '');
        setBranchesError(activeBranches.length ? '' : 'No active branches found on this server.');
      } catch (err) {
        setBranchesError(err.message || 'Unable to load branches from this server.');
      } finally {
        setBranchesLoading(false);
      }
    });
  }, []);

  const handleLogin = async () => {
    if (!username.trim() || !password) {
      setError('Enter both username and password');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await setApiBaseUrl(serverUrl);
      const branchRows = await apiFetch('/auth/branches');
      const activeBranches = Array.isArray(branchRows) ? branchRows : [];
      const displayedBranch = branches.find((branch) => String(branch.id) === branchId);
      setBranches(activeBranches);
      const selectedBranch = activeBranches.find((branch) => String(branch.id) === branchId) || activeBranches[0];
      if (activeBranches.length && !selectedBranch) throw new Error('Please select your assigned branch.');
      if (selectedBranch && (!displayedBranch || displayedBranch.branch_code !== selectedBranch.branch_code || displayedBranch.branch_name !== selectedBranch.branch_name)) {
        setBranchId(String(selectedBranch.id));
        throw new Error('Branch list refreshed from this server. Confirm your assigned branch and sign in again.');
      }
      const selectedId = selectedBranch?.id ? String(selectedBranch.id) : '';
      setBranchId(selectedId);
      await login(username.trim(), password, selectedId);
    } catch (err) {
      setError(err?.message || 'Unable to authenticate with Micro360 server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.brandBox}>
          <View style={styles.logoMark}>
            <Text style={styles.logoMarkText}>M360</Text>
          </View>
          <Text style={styles.brandTitle}>Micro360 Mobile</Text>
          <Text style={styles.brandSubtitle}>
            Field Collection, Geo-Attendance &amp; Supervisor Approvals ({PACKAGE_ID})
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Staff Sign In</Text>
          <Text style={styles.cardSub}>
            Sign in with your CRM staff account and assigned branch
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Username / Employee Code</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            placeholder="e.g. admin or aravind.field"
            placeholderTextColor={COLORS.slate400}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.label}>Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={styles.passwordInput}
              value={password}
              onChangeText={setPassword}
              placeholder="Enter password"
              placeholderTextColor={COLORS.slate400}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
            />
            <TouchableOpacity
              onPress={() => setShowPassword((p) => !p)}
              style={styles.toggleBtn}
            >
              <Text style={styles.toggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Assigned Branch</Text>
          <TouchableOpacity style={styles.branchSelect} onPress={() => setBranchPickerOpen(true)} disabled={branchesLoading || branches.length === 0} accessibilityRole="button" accessibilityLabel="Choose assigned branch">
            <MaterialCommunityIcons name="office-building-outline" size={20} color={COLORS.primary} style={styles.branchIcon} />
            <Text numberOfLines={1} style={[styles.branchValue, !branchId && styles.branchPlaceholder]}>
              {branchesLoading ? 'Loading branches…' : branches.find((branch) => String(branch.id) === branchId)?.branch_name || 'No active branch available'}
              {branches.find((branch) => String(branch.id) === branchId)?.branch_code ? ` (${branches.find((branch) => String(branch.id) === branchId).branch_code})` : ''}
            </Text>
            <MaterialCommunityIcons name="chevron-down" size={22} color={COLORS.slate500} />
          </TouchableOpacity>
          {branchesError ? <Text style={styles.branchError}>{branchesError}</Text> : null}

          <TouchableOpacity
            onPress={() => setShowServerConfig((s) => !s)}
            style={styles.configToggle}
          >
            <Text style={styles.configToggleText}>
              {showServerConfig ? 'Hide Server URL' : 'Configure API Server URL'}
            </Text>
          </TouchableOpacity>

          {showServerConfig ? (
            <View style={styles.serverWrap}>
              <Text style={styles.label}>Micro360 Server URL</Text>
              <TextInput
                style={styles.input}
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder={DEFAULT_SERVER_URL}
                placeholderTextColor={COLORS.slate400}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Text style={styles.hintText}>
                Default Android Emulator backend: {DEFAULT_SERVER_URL}
              </Text>
              <View style={styles.presetRow}>
                <TouchableOpacity style={styles.presetBtn} onPress={() => setServerUrl(LOCAL_EMULATOR_SERVER_URL)}>
                  <Text style={styles.presetText}>Emulator :4000</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.presetBtn} onPress={() => setServerUrl(LOCAL_HOST_SERVER_URL)}>
                  <Text style={styles.presetText}>USB/Local :4000</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.presetBtn} onPress={() => setServerUrl(CLOUD_SERVER_URL)}>
                  <Text style={styles.presetText}>Cloud Host</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.loginBtn, submitting && styles.loginBtnDisabled]}
            onPress={handleLogin}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.loginBtnText}>Sign In to Micro360</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
      <Modal visible={branchPickerOpen} transparent animationType="fade" onRequestClose={() => setBranchPickerOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.branchPanel}>
            <Text style={styles.branchPanelTitle}>Choose Assigned Branch</Text>
            <Text style={styles.branchPanelHint}>Select the branch linked to your CRM staff account.</Text>
            <ScrollView style={styles.branchList} keyboardShouldPersistTaps="handled">
              {branches.map((branch) => {
                const selected = String(branch.id) === branchId;
                return <TouchableOpacity key={branch.id} style={[styles.branchOption, selected && styles.branchOptionSelected]} onPress={() => { setBranchId(String(branch.id)); setBranchPickerOpen(false); }}>
                  <View style={styles.branchOptionText}><Text style={[styles.branchOptionName, selected && styles.branchOptionNameSelected]}>{branch.branch_name}</Text><Text style={styles.branchOptionCode}>{branch.branch_code}</Text></View>
                  {selected ? <MaterialCommunityIcons name="check-circle" size={20} color={COLORS.primary} style={styles.branchCheck} /> : null}
                </TouchableOpacity>;
              })}
              {!branches.length && !branchesLoading ? <Text style={styles.branchEmpty}>{branchesError || 'No active branches found.'}</Text> : null}
            </ScrollView>
            <TouchableOpacity style={styles.branchCancel} onPress={() => setBranchPickerOpen(false)}><Text style={styles.branchCancelText}>Close</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: COLORS.bg
  },
  brandBox: { alignItems: 'center', marginBottom: 24 },
  logoMark: {
    width: 60,
    height: 60,
    borderRadius: 16,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12
  },
  logoMarkText: { color: COLORS.white, fontSize: 18, fontWeight: '800' },
  brandTitle: { fontSize: 24, fontWeight: '800', color: COLORS.slate900 },
  brandSubtitle: { fontSize: 12, color: COLORS.slate500, textAlign: 'center', marginTop: 4 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border
  },
  cardTitle: { fontSize: 18, fontWeight: '700', color: COLORS.slate900 },
  cardSub: { fontSize: 12, color: COLORS.slate500, marginTop: 4, marginBottom: 16 },
  errorBox: {
    backgroundColor: COLORS.roseSoft,
    borderColor: '#FECDD3',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12
  },
  errorText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  label: { fontSize: 12, fontWeight: '600', color: COLORS.slate700, marginBottom: 6, marginTop: 10 },
  input: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.slate900
  },
  branchSelect: { minHeight: 48, flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surfaceAlt, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingHorizontal: 12 },
  branchIcon: { marginRight: 10 },
  branchValue: { flex: 1, color: COLORS.slate900, fontSize: 14, fontWeight: '600' },
  branchPlaceholder: { color: COLORS.slate400 },
  branchError: { color: COLORS.rose, fontSize: 11, marginTop: 5 },
  modalOverlay: { flex: 1, backgroundColor: '#0F172A88', justifyContent: 'center', padding: 20 },
  branchPanel: { maxHeight: '75%', backgroundColor: COLORS.surface, borderRadius: 18, padding: 18, borderWidth: 1, borderColor: COLORS.border },
  branchPanelTitle: { color: COLORS.slate900, fontSize: 17, fontWeight: '800' },
  branchPanelHint: { color: COLORS.slate500, fontSize: 12, marginTop: 4, marginBottom: 12 },
  branchList: { flexGrow: 0 },
  branchOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: COLORS.border, marginBottom: 7, backgroundColor: COLORS.surface },
  branchOptionSelected: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySoft },
  branchOptionText: { flex: 1 },
  branchOptionName: { color: COLORS.slate900, fontSize: 13, fontWeight: '700' },
  branchOptionNameSelected: { color: COLORS.primary },
  branchOptionCode: { color: COLORS.slate500, fontSize: 11, marginTop: 2 },
  branchCheck: { marginLeft: 10 },
  branchEmpty: { color: COLORS.slate500, fontSize: 12, paddingVertical: 14, textAlign: 'center' },
  branchCancel: { alignSelf: 'flex-end', paddingHorizontal: 12, paddingVertical: 9, marginTop: 6 },
  branchCancelText: { color: COLORS.primary, fontSize: 13, fontWeight: '700' },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.slate900
  },
  toggleBtn: { paddingHorizontal: 12, paddingVertical: 10 },
  toggleText: { fontSize: 12, fontWeight: '700', color: COLORS.primary },
  configToggle: { marginTop: 12, alignSelf: 'flex-start' },
  configToggleText: { fontSize: 12, fontWeight: '600', color: COLORS.primary },
  serverWrap: { marginTop: 6 },
  hintText: { fontSize: 11, color: COLORS.slate500, marginTop: 4 },
  presetRow: { flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  presetBtn: {
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8
  },
  presetText: { fontSize: 11, fontWeight: '700', color: COLORS.primary },
  loginBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 20
  },
  loginBtnDisabled: { opacity: 0.65 },
  loginBtnText: { color: COLORS.white, fontSize: 15, fontWeight: '700' }
});
