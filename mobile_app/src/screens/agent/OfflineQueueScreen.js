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
import { useAuth } from '../../context/AuthContext';
import {
  clearSyncedOfflineItems,
  getOfflineQueue,
  removeOfflineItem
} from '../../services/offlineSync';
import { COLORS } from '../../utils/theme';

export default function OfflineQueueScreen() {
  const { syncAllOffline, refreshQueueCount } = useAuth();
  const [queue, setQueue] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState(null);

  const loadQueue = useCallback(async () => {
    const items = await getOfflineQueue();
    setQueue(items);
    await refreshQueueCount();
    setRefreshing(false);
  }, [refreshQueueCount]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleSyncAll = async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await syncAllOffline();
      setQueue(res.queue || []);
      setBanner({
        type: res.failedCount > 0 ? 'err' : 'ok',
        text: `Synced ${res.syncedCount} item(s). Remaining failed: ${res.failedCount}.`
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleClearSynced = async () => {
    const next = await clearSyncedOfflineItems();
    setQueue(next);
    await refreshQueueCount();
  };

  const handleRemove = async (id) => {
    const next = await removeOfflineItem(id);
    setQueue(next);
    await refreshQueueCount();
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadQueue(); }} />}
    >
      <View style={styles.actionsCard}>
        <Text style={styles.title}>Offline Field Queue ({queue.length})</Text>
        <Text style={styles.sub}>
          Spot collections and surveys captured without internet are stored securely on device until synced.
        </Text>
        <View style={styles.btnRow}>
          <TouchableOpacity style={[styles.btn, styles.btnPrimary]} disabled={syncing} onPress={handleSyncAll}>
            {syncing ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.btnText}>Sync All Now</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btn, styles.btnSlate]} onPress={handleClearSynced}>
            <Text style={styles.btnText}>Clear Synced</Text>
          </TouchableOpacity>
        </View>
      </View>

      {banner ? (
        <View style={[styles.banner, banner.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
          <Text style={banner.type === 'ok' ? styles.bannerOkText : styles.bannerErrText}>{banner.text}</Text>
        </View>
      ) : null}

      {queue.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>All field operations are synced. Queue is empty.</Text>
        </View>
      ) : (
        queue.map((item) => (
          <View key={item.id} style={styles.itemCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.itemTitle}>{item.title || item.type}</Text>
              <View
                style={[
                  styles.statusBadge,
                  item.status === 'SYNCED'
                    ? styles.badgeOk
                    : item.status === 'FAILED'
                      ? styles.badgeErr
                      : styles.badgeAmber
                ]}
              >
                <Text style={styles.badgeText}>{item.status}</Text>
              </View>
            </View>
            <Text style={styles.itemMeta}>
              {item.endpoint} · {String(item.createdAt || '').slice(0, 19).replace('T', ' ')}
            </Text>
            {item.lastError ? <Text style={styles.errMsg}>Error: {item.lastError}</Text> : null}
            <TouchableOpacity onPress={() => handleRemove(item.id)} style={styles.delBtn}>
              <Text style={styles.delText}>Discard Entry</Text>
            </TouchableOpacity>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 30 },
  actionsCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  title: { fontSize: 16, fontWeight: '700', color: COLORS.slate900 },
  sub: { fontSize: 12, color: COLORS.slate500, marginTop: 4 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  btn: { flex: 1, borderRadius: 10, paddingVertical: 11, alignItems: 'center' },
  btnPrimary: { backgroundColor: COLORS.primary },
  btnSlate: { backgroundColor: COLORS.slate700 },
  btnText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  banner: { borderRadius: 10, padding: 10, marginBottom: 10 },
  bannerOk: { backgroundColor: COLORS.emeraldSoft },
  bannerErr: { backgroundColor: COLORS.roseSoft },
  bannerOkText: { color: COLORS.emerald, fontSize: 12, fontWeight: '600' },
  bannerErrText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border
  },
  emptyText: { fontSize: 12, color: COLORS.slate500 },
  itemCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { fontSize: 13, fontWeight: '700', color: COLORS.slate900, flex: 1, paddingRight: 8 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeOk: { backgroundColor: COLORS.emeraldSoft },
  badgeErr: { backgroundColor: COLORS.roseSoft },
  badgeAmber: { backgroundColor: COLORS.amberSoft },
  badgeText: { fontSize: 10, fontWeight: '800', color: COLORS.slate900 },
  itemMeta: { fontSize: 11, color: COLORS.slate500, marginTop: 4 },
  errMsg: { fontSize: 11, color: COLORS.rose, marginTop: 4 },
  delBtn: { alignSelf: 'flex-end', marginTop: 8 },
  delText: { fontSize: 11, fontWeight: '700', color: COLORS.rose }
});
