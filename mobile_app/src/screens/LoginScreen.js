import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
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

  useEffect(() => {
    getServerUrl().then((u) => {
      if (u) setServerUrl(u);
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
      await login(username.trim(), password);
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
            Role permissions and branch visibility scope apply automatically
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
