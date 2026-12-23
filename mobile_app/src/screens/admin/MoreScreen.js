import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { COLORS } from '../../utils/theme';

const LINKS = [
  { name: 'Operations', description: 'Loan passbooks, lifecycle stages, and cash transfers', keys: ['staff_role.management'] },
  { name: 'Reports', description: 'Portfolio and collection reports', keys: ['reports.demand_vs_collection', 'reports.par', 'reports.loan', 'reports.bill_reports'] },
  { name: 'Accounts', description: 'Ledgers, vouchers, cash and bank books, and balance reports', keys: ['accounts.ledger_create', 'accounts.voucher', 'accounts.day_book', 'accounts.cash_book', 'accounts.bank_book', 'accounts.trial_balance', 'accounts.profit_loss', 'accounts.balance_sheet'] },
  { name: 'Staff', description: 'Staff accounts, branch assignment, and status', keys: ['staff_role.management'] },
  { name: 'Roles', description: 'Role data scope and module permissions', keys: ['staff_role.management'] },
  { name: 'Attendance', description: 'Staff attendance and sync status', keys: ['staff_role.attendance'] }
];

export default function MoreScreen({ navigation }) {
  const [masterOpen, setMasterOpen] = useState(true);
  const { screenPermissions = {}, roleCode } = useAuth();
  const hasMatrix = Object.keys(screenPermissions).length > 0;
  const canAccess = (key) => roleCode === 'SUPER_ADMIN' || !hasMatrix || Boolean(screenPermissions[key]?.access);
  const masterItems = [
    ['Location / Center Master', 'Locations and branch centers', 'master.locations'],
    ['Group Master', 'JLG / SHG groups and collection setup', 'master.groups'],
    ['Scheme Master', 'Loan products and repayment scheme settings', 'master.schemes']
  ].filter(([, , key]) => canAccess(key));
  const visibleLinks = LINKS.filter((item) => item.keys.some(canAccess));
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>More</Text>
      <Text style={styles.subtitle}>Additional tools and reports</Text>
      {masterItems.length ? <TouchableOpacity style={styles.item} onPress={() => setMasterOpen((open) => !open)} accessibilityRole="button" accessibilityLabel="Master">
        <View style={styles.itemText}><Text style={styles.itemTitle}>Master</Text><Text style={styles.itemDescription}>Locations, groups, and loan schemes</Text></View>
        <Text style={styles.arrow}>{masterOpen ? '⌄' : '›'}</Text>
      </TouchableOpacity> : null}
      {masterOpen && masterItems.length ? (
        <View style={styles.masterChildren}>
          {masterItems.map(([name, description]) => (
            <TouchableOpacity key={name} style={styles.masterItem} onPress={() => navigation.navigate(name)}>
              <Text style={styles.masterDot}>•</Text>
              <View style={styles.itemText}><Text style={styles.itemTitle}>{name}</Text><Text style={styles.itemDescription}>{description}</Text></View>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      {visibleLinks.map((item) => (
        <TouchableOpacity
          key={item.name}
          style={styles.item}
          onPress={() => navigation.navigate(item.name)}
          accessibilityRole="button"
          accessibilityLabel={item.name}
        >
          <View style={styles.itemText}>
            <Text style={styles.itemTitle}>{item.name}</Text>
            <Text style={styles.itemDescription}>{item.description}</Text>
          </View>
          <Text style={styles.arrow}>›</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 16, paddingBottom: 28 },
  title: { color: COLORS.slate900, fontSize: 22, fontWeight: '800' },
  subtitle: { color: COLORS.slate500, fontSize: 13, marginTop: 4, marginBottom: 16 },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, padding: 14, marginBottom: 10 },
  itemText: { flex: 1 },
  itemTitle: { color: COLORS.slate900, fontSize: 15, fontWeight: '700' },
  itemDescription: { color: COLORS.slate500, fontSize: 12, marginTop: 4 },
  masterChildren: { borderLeftWidth: 1, borderLeftColor: '#BFDBFE', marginLeft: 15, paddingLeft: 10, marginBottom: 8 },
  masterItem: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 11, marginBottom: 7 },
  masterDot: { color: COLORS.primary, fontSize: 18, marginRight: 9 },
  arrow: { color: COLORS.primary, fontSize: 28, marginLeft: 10 }
});
