import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  PermissionsAndroid,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { launchCamera } from 'react-native-image-picker';
import { apiFetch } from '../config/api';
import { useAuth } from '../context/AuthContext';
import { enqueueOfflineAttendance } from '../services/offlineSyncService';
import { COLORS, scopeLabel, todayISO } from '../utils/theme';

export default function AttendanceScreen() {
  const { user, logout, refreshQueueCount, pendingSyncCount } = useAuth();
  const [date] = useState(todayISO());
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selfieUri, setSelfieUri] = useState('');
  const [selfieData, setSelfieData] = useState('');
  const [gpsLat, setGpsLat] = useState('');
  const [gpsLng, setGpsLng] = useState('');
  const [gpsAccuracy, setGpsAccuracy] = useState('');
  const [locating, setLocating] = useState(false);
  const [locationLabel, setLocationLabel] = useState(user?.branch_name || 'Field Geo-Fence Zone');
  const [remarks, setRemarks] = useState('');
  const [banner, setBanner] = useState(null);
  const [onDuty, setOnDuty] = useState(false);

  const loadLogs = useCallback(async () => {
    try {
      const data = await apiFetch(`/attendance?date=${encodeURIComponent(date)}`);
      setLogs(Array.isArray(data) ? data : []);
    } catch (err) {
      setBanner({ type: 'err', text: `Live logs unavailable (${err.message})` });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [date]);

  const requestAndroidPermission = async (permission, title, message) => {
    if (Platform.OS !== 'android') return true;
    const granted = await PermissionsAndroid.request(permission, {
      title,
      message,
      buttonPositive: 'Allow',
      buttonNegative: 'Deny'
    });
    return granted === PermissionsAndroid.RESULTS.GRANTED;
  };

  const captureGps = useCallback(async () => {
    setLocating(true);
    try {
      const hasPerm = await requestAndroidPermission(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        'Location Permission',
        'Micro360 requires GPS coordinates to verify field geo-attendance.'
      );
      if (!hasPerm) {
        setBanner({ type: 'err', text: 'GPS location permission denied.' });
        setLocating(false);
        return;
      }

      Geolocation.getCurrentPosition(
        (pos) => {
          setGpsLat(pos.coords.latitude.toFixed(6));
          setGpsLng(pos.coords.longitude.toFixed(6));
          setGpsAccuracy(pos.coords.accuracy ? `${Math.round(pos.coords.accuracy)}m` : '');
          setLocating(false);
        },
        (err) => {
          setBanner({ type: 'err', text: `GPS error: ${err.message}` });
          setLocating(false);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
    } catch (err) {
      setBanner({ type: 'err', text: err.message });
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
    captureGps();
    apiFetch(`/attendance/current?date=${encodeURIComponent(date)}`).then((row) => setOnDuty(Boolean(row?.check_in_time && !row?.check_out_time))).catch(() => {});
  }, [loadLogs, captureGps]);

  useEffect(() => {
    if (!onDuty) return undefined;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const { captureAndLogStaffLocation } = await import('../services/staffLocationService');
        await captureAndLogStaffLocation({ staffId: user?.id, attendanceDate: date, actionTag: 'Location Ping' });
      } catch (_) {
        // The next periodic ping retries if GPS or network is temporarily unavailable.
      } finally {
        busy = false;
      }
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [onDuty, user?.id, date]);

  const captureLiveSelfie = async () => {
    setBanner(null);
    const hasCamera = await requestAndroidPermission(
      PermissionsAndroid.PERMISSIONS.CAMERA,
      'Camera Permission',
      'Micro360 needs front camera access to capture your attendance selfie.'
    );
    if (!hasCamera) {
      setBanner({ type: 'err', text: 'Camera permission is required for selfie attendance.' });
      return;
    }

    const result = await launchCamera({
      mediaType: 'photo',
      cameraType: 'front',
      includeBase64: true,
      maxWidth: 480,
      maxHeight: 480,
      quality: 0.65,
      saveToPhotos: false
    });

    if (result.didCancel) return;
    if (result.errorCode) {
      setBanner({ type: 'err', text: result.errorMessage || result.errorCode });
      return;
    }
    const asset = result.assets?.[0];
    if (!asset?.base64) {
      setBanner({ type: 'err', text: 'Camera did not return a selfie image.' });
      return;
    }
    const mime = asset.type || 'image/jpeg';
    setSelfieUri(asset.uri || '');
    setSelfieData(`data:${mime};base64,${asset.base64}`);
  };

  const handlePunch = async (punchType) => {
    const isOut = String(punchType || 'IN').toUpperCase() === 'OUT';
    if (!selfieData) {
      setBanner({ type: 'err', text: 'Capture a live camera selfie before punching in/out.' });
      return;
    }
    if (!gpsLat || !gpsLng) {
      setBanner({ type: 'err', text: 'Wait for GPS coordinates or tap Refresh GPS.' });
      return;
    }

    const payload = {
      staffId: user?.id,
      punchType,
      date,
      selfieData,
      gpsLat: Number(gpsLat),
      gpsLng: Number(gpsLng),
      locationLabel: locationLabel.trim(),
      remarks: remarks.trim(),
      punchSource: 'MOBILE_APP'
    };

    setSubmitting(true);
    setBanner(null);
    try {
      const saved = await apiFetch('/attendance/selfie-punch', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      try {
        const { captureAndLogStaffLocation } = await import('../services/staffLocationService');
        await captureAndLogStaffLocation({ staffId: user?.id, attendanceDate: date, actionTag: isOut ? 'Check-Out' : 'Check-In' });
      } catch (_) {}
      setOnDuty(!isOut);
      const rec = saved?.record || saved || {};
      const punchTime = punchType === 'OUT' ? rec.check_out_time : rec.check_in_time;
      setBanner({
        type: 'ok',
        text: `Selfie ${punchType === 'OUT' ? 'Punch-Out' : 'Punch-In'} saved (${punchTime || 'OK'}) at ${gpsLat}, ${gpsLng}`
      });
      setRemarks('');
      await loadLogs();
    } catch (err) {
      await enqueueOfflineAttendance(
        payload,
        `Selfie ${punchType} (${user?.full_name || 'Staff'} · ${date})`
      );
      await refreshQueueCount();
      setBanner({
        type: 'ok',
        text: `Offline mode (${err.message}). Selfie ${punchType} saved to Sync Queue.`
      });
      setRemarks('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadLogs();
          }}
        />
      }
    >
      <View style={styles.profileCard}>
        <View style={styles.rowBetween}>
          <View style={styles.flex1}>
            <Text style={styles.profileName}>{user?.full_name || 'Staff Member'}</Text>
            <Text style={styles.profileSub}>
              {user?.role_name || user?.role_code} · Scope: {scopeLabel(user?.data_scope)} · Pending Sync: {pendingSyncCount}
            </Text>
          </View>
          <TouchableOpacity onPress={logout} style={styles.logoutBtn}>
            <Text style={styles.logoutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Live Camera Selfie &amp; GPS Attendance ({date})</Text>
        <Text style={styles.helper}>
          Takes a front-camera selfie and real-time GPS coordinates. Queues offline automatically if signal drops.
        </Text>

        {banner ? (
          <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
            <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
          </View>
        ) : null}

        <View style={styles.selfieBox}>
          {selfieUri ? (
            <Image source={{ uri: selfieUri }} style={styles.selfieImg} />
          ) : (
            <View style={styles.selfiePlaceholder}>
              <Text style={styles.selfiePlaceholderText}>No Selfie Captured Yet</Text>
            </View>
          )}
          <TouchableOpacity style={styles.camBtn} onPress={captureLiveSelfie}>
            <Text style={styles.camBtnText}>{selfieUri ? 'Retake Live Selfie' : 'Open Front Camera'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.rowBetween}>
          <Text style={styles.label}>GPS Location {gpsAccuracy ? `(±${gpsAccuracy})` : ''}</Text>
          <TouchableOpacity onPress={captureGps} disabled={locating}>
            <Text style={styles.linkText}>{locating ? 'Locating...' : 'Refresh GPS'}</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.gpsRow}>
          <View style={styles.gpsField}>
            <TextInput
              style={styles.input}
              value={gpsLat}
              onChangeText={setGpsLat}
              placeholder="Latitude"
              placeholderTextColor={COLORS.slate400}
              keyboardType="numeric"
            />
          </View>
          <View style={styles.gpsField}>
            <TextInput
              style={styles.input}
              value={gpsLng}
              onChangeText={setGpsLng}
              placeholder="Longitude"
              placeholderTextColor={COLORS.slate400}
              keyboardType="numeric"
            />
          </View>
        </View>

        <Text style={styles.label}>Location / Center Label</Text>
        <TextInput style={styles.input} value={locationLabel} onChangeText={setLocationLabel} />

        <Text style={styles.label}>Remarks (Optional)</Text>
        <TextInput
          style={styles.input}
          value={remarks}
          onChangeText={setRemarks}
          placeholder="Field center or branch note"
          placeholderTextColor={COLORS.slate400}
        />

        <View style={styles.btnRow}>
          <TouchableOpacity
            style={[styles.punchBtn, styles.punchIn]}
            disabled={submitting}
            onPress={() => handlePunch('IN')}
          >
            {submitting ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.punchText}>Selfie Punch-In</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.punchBtn, styles.punchOut]}
            disabled={submitting}
            onPress={() => handlePunch('OUT')}
          >
            <Text style={styles.punchText}>Selfie Punch-Out</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Today&apos;s Attendance Logs</Text>
        {loading ? (
          <ActivityIndicator style={styles.loader} color={COLORS.primary} />
        ) : logs.length === 0 ? (
          <Text style={styles.empty}>No attendance records for {date}</Text>
        ) : (
          logs.map((row) => (
            <View key={`att-${row.staff_id}-${row.attendance_date}`} style={styles.logItem}>
              <View style={styles.rowBetween}>
                <Text style={styles.logName}>{row.full_name}</Text>
                <View style={styles.statusTag}>
                  <Text style={styles.statusTagText}>{row.status || 'PENDING'}</Text>
                </View>
              </View>
              <Text style={styles.logMeta}>
                In: {row.check_in_time || '--'} · Out: {row.check_out_time || '--'} · {row.punch_source || 'WEB'}
              </Text>
              {row.location_label ? <Text style={styles.logLoc}>{row.location_label}</Text> : null}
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
  profileCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1, paddingRight: 8 },
  profileName: { fontSize: 16, fontWeight: '700', color: COLORS.slate900 },
  profileSub: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  logoutBtn: { backgroundColor: COLORS.roseSoft, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  logoutText: { color: COLORS.rose, fontSize: 12, fontWeight: '700' },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: COLORS.slate900 },
  helper: { fontSize: 12, color: COLORS.slate500, marginTop: 4, marginBottom: 8 },
  banner: { borderRadius: 10, padding: 10, marginVertical: 8 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  selfieBox: {
    alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 12,
    marginVertical: 8
  },
  selfieImg: { width: 120, height: 120, borderRadius: 60, marginBottom: 10 },
  selfiePlaceholder: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10
  },
  selfiePlaceholderText: { fontSize: 11, fontWeight: '600', color: COLORS.primary, textAlign: 'center', padding: 8 },
  camBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8 },
  camBtnText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  linkText: { fontSize: 12, fontWeight: '700', color: COLORS.primary, marginTop: 8 },
  gpsRow: { flexDirection: 'row', gap: 10 },
  gpsField: { flex: 1 },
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
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  punchBtn: { flex: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  punchIn: { backgroundColor: COLORS.emerald },
  punchOut: { backgroundColor: COLORS.indigo },
  punchText: { color: COLORS.white, fontSize: 13, fontWeight: '700' },
  loader: { marginVertical: 20 },
  empty: { fontSize: 12, color: COLORS.slate500, marginTop: 10 },
  logItem: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 10, marginTop: 6 },
  logName: { fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  logMeta: { fontSize: 11, color: COLORS.slate700, marginTop: 3 },
  logLoc: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  statusTag: { backgroundColor: COLORS.primarySoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusTagText: { color: COLORS.primary, fontSize: 10, fontWeight: '700' }
});
