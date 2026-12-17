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
import { apiFetch } from '../../services/api';
import { COLORS, formatINR, scopeLabel } from '../../utils/theme';

export default function AgentRouteScreen({ navigation }) {
  const { user, pendingSyncCount } = useAuth();
  const [groups, setGroups] = useState([]);
  const [indDue, setIndDue] = useState([]);
  const [monthlyDue, setMonthlyDue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadRoute = useCallback(async () => {
    try {
      const [gList, wList, mList] = await Promise.all([
        apiFetch('/master/groups'),
        apiFetch('/billing/individual-sheet?frequency=WEEKLY'),
        apiFetch('/billing/individual-sheet?frequency=MONTHLY_FLAT')
      ]);
      setGroups(Array.isArray(gList) ? gList : []);
      setIndDue(Array.isArray(wList) ? wList : []);
      setMonthlyDue(Array.isArray(mList) ? mList : []);
    } catch {
      // Keeps cached route state if offline
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadRoute();
  }, [loadRoute]);

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadRoute(); }} />}
    >
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>Field Collection Route</Text>
        <Text style={styles.heroSub}>
          {user?.full_name} · {scopeLabel(user?.data_scope)}
        </Text>
        <View style={styles.heroStats}>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Groups</Text>
            <Text style={styles.statVal}>{groups.length}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Ind. Due</Text>
            <Text style={styles.statVal}>{indDue.length + monthlyDue.length}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Offline Queue</Text>
            <Text style={styles.statVal}>{pendingSyncCount}</Text>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Scheduled Centers / Groups</Text>
          <TouchableOpacity onPress={() => navigation?.navigate('Spot Billing', { mode: 'GROUP' })}>
            <Text style={styles.linkText}>Open Billing</Text>
          </TouchableOpacity>
        </View>
        {loading && groups.length === 0 ? (
          <ActivityIndicator style={styles.loader} color={COLORS.primary} />
        ) : groups.length === 0 ? (
          <Text style={styles.empty}>No assigned groups found.</Text>
        ) : (
          groups.map((g) => (
            <TouchableOpacity
              key={`rt-grp-${g.id}`}
              style={styles.routeItem}
              onPress={() => navigation?.navigate('Spot Billing', { mode: 'GROUP', groupId: g.id })}
            >
              <View style={styles.flex1}>
                <Text style={styles.itemTitle}>{g.group_name}</Text>
                <Text style={styles.itemSub}>
                  {g.group_code} · {g.location_name || g.branch_name} · {g.collection_day || g.collection_type}
                </Text>
              </View>
              <Text style={styles.collectTag}>Collect</Text>
            </TouchableOpacity>
          ))
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Monthly Interest (Flat) Accounts</Text>
          <TouchableOpacity onPress={() => navigation?.navigate('Spot Billing', { mode: 'MONTHLY_FLAT' })}>
            <Text style={styles.linkText}>Collect Flat Int.</Text>
          </TouchableOpacity>
        </View>
        {monthlyDue.length === 0 ? (
          <Text style={styles.empty}>No active Monthly Interest (Flat) loans in route.</Text>
        ) : (
          monthlyDue.slice(0, 6).map((row) => (
            <TouchableOpacity
              key={`rt-mi-${row.loan_id}`}
              style={styles.routeItem}
              onPress={() => navigation?.navigate('Spot Billing', { mode: 'MONTHLY_FLAT' })}
            >
              <View style={styles.flex1}>
                <Text style={styles.itemTitle}>{row.customer_name}</Text>
                <Text style={styles.itemSub}>
                  {row.loan_no} · Orig {formatINR(row.principal_amount)} · Rem {formatINR(row.outstanding_principal)}
                </Text>
              </View>
              <Text style={styles.dueAmt}>{formatINR(row.interest_due_now)}</Text>
            </TouchableOpacity>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 28 },
  hero: { backgroundColor: COLORS.primaryDark, borderRadius: 14, padding: 16, marginBottom: 12 },
  heroTitle: { color: COLORS.white, fontSize: 18, fontWeight: '800' },
  heroSub: { color: '#DBEAFE', fontSize: 12, marginTop: 2 },
  heroStats: { flexDirection: 'row', gap: 8, marginTop: 12 },
  statBox: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 10,
    padding: 10
  },
  statLabel: { color: '#DBEAFE', fontSize: 10, fontWeight: '600' },
  statVal: { color: COLORS.white, fontSize: 16, fontWeight: '800', marginTop: 2 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  flex1: { flex: 1 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: COLORS.slate900 },
  linkText: { fontSize: 12, fontWeight: '700', color: COLORS.primary },
  loader: { marginVertical: 16 },
  empty: { fontSize: 12, color: COLORS.slate500, marginTop: 10 },
  routeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 11,
    marginTop: 6
  },
  itemTitle: { fontSize: 13, fontWeight: '700', color: COLORS.slate900 },
  itemSub: { fontSize: 11, color: COLORS.slate500, marginTop: 2 },
  collectTag: {
    color: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    fontSize: 11,
    fontWeight: '700'
  },
  dueAmt: { fontSize: 13, fontWeight: '800', color: COLORS.indigo }
});
