import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiFetch } from '../../config/api';
import { COLORS, formatINR } from '../../utils/theme';

const VIEWS = [
  ['overview', 'Overview'], ['ledgers', 'Ledgers'], ['vouchers', 'Vouchers'], ['day_book', 'Day Book'],
  ['cash_book', 'Cash Book'], ['bank_book', 'Bank Book'], ['trial_balance', 'Trial Balance'],
  ['profit_loss', 'Profit & Loss'], ['balance_sheet', 'Balance Sheet'], ['transfers', 'Cash Transfers'], ['cash_tally', 'Cash Tally']
];

function Row({ title, subtitle, amount, amountLabel }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title || '—'}</Text>
        {subtitle ? <Text style={styles.rowSubtitle}>{subtitle}</Text> : null}
      </View>
      <View style={styles.amountWrap}>
        {amountLabel ? <Text style={styles.rowSubtitle}>{amountLabel}</Text> : null}
        {amount !== undefined ? <Text style={styles.amount}>{formatINR(amount)}</Text> : null}
      </View>
    </View>
  );
}

export default function AccountsScreen() {
  const [view, setView] = useState('overview');
  const [data, setData] = useState(null);
  const [transfers, setTransfers] = useState([]);
  const [cashInfo, setCashInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    const to = new Date().toISOString().slice(0, 10);
    const from = `${to.slice(0, 7)}-01`;
    try {
      const [overview, transferRows, denominations] = await Promise.all([
        apiFetch(`/accounts/overview?from=${from}&to=${to}`),
        apiFetch('/accounts/cash-transfers').catch(() => []),
        apiFetch('/accounts/cash-denominations').catch(() => null)
      ]);
      setData(overview || {});
      setTransfers(Array.isArray(transferRows) ? transferRows : []);
      setCashInfo(denominations);
    } catch (err) {
      setError(err.message || 'Unable to load CRM accounting data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const ledgers = data?.ledgers || [];
  const rowsForView = () => {
    if (view === 'ledgers') return ledgers.map((row) => ({ title: `${row.ledger_code} · ${row.ledger_name}`, subtitle: row.account_group, amount: row.closing_balance }));
    if (view === 'vouchers') return (data?.vouchers || []).map((row) => ({ title: `${row.voucher_no} · ${row.voucher_type}`, subtitle: `${row.voucher_date} · Dr ${row.debit_ledger_name} / Cr ${row.credit_ledger_name} · ${row.narration || ''}`, amount: row.amount }));
    if (view === 'day_book') return (data?.dayBook || []).map((row) => ({ title: `${row.voucher_no} · ${row.source_type || 'Entry'}`, subtitle: `${row.entry_date} · ${row.branch_name || ''} · ${row.narration || ''}`, amount: row.net_cash_out ?? row.sanctioned_amount }));
    if (view === 'cash_book') return (data?.cashBook || []).map((row) => ({ title: `${row.entry_date} · ${row.voucher_no}`, subtitle: `${row.ledger_name} · ${row.narration || row.source_type || ''}`, amount: Number(row.debit_amount || 0) - Number(row.credit_amount || 0), amountLabel: 'Net' }));
    if (view === 'bank_book') return (data?.bankBook || []).map((row) => ({ title: `${row.entry_date} · ${row.voucher_no}`, subtitle: `${row.ledger_name} · ${row.narration || row.source_type || ''}`, amount: Number(row.debit_amount || 0) - Number(row.credit_amount || 0), amountLabel: 'Net' }));
    if (view === 'trial_balance') return (data?.trialBalance || []).map((row) => ({ title: `${row.ledger_code} · ${row.ledger_name}`, subtitle: `${row.account_group} · Dr ${formatINR(row.total_debit)} / Cr ${formatINR(row.total_credit)}`, amount: Number(row.debit_balance || 0) || Number(row.credit_balance || 0), amountLabel: Number(row.debit_balance || 0) > 0 ? 'Debit balance' : 'Credit balance' }));
    if (view === 'profit_loss') return [
      ...(data?.profitLoss?.incomeRows || []).map((row) => ({ title: row.ledger_name, subtitle: 'Income', amount: row.closing_balance })),
      ...(data?.profitLoss?.expenseRows || []).map((row) => ({ title: row.ledger_name, subtitle: 'Expense', amount: row.closing_balance })),
      { title: 'Net Profit', subtitle: 'Income minus expenses', amount: data?.profitLoss?.netProfit }
    ];
    if (view === 'balance_sheet') return [
      ...(data?.balanceSheet?.assetRows || []).map((row) => ({ title: row.ledger_name, subtitle: 'Asset', amount: row.closing_balance })),
      ...(data?.balanceSheet?.liabilityRows || []).map((row) => ({ title: row.ledger_name, subtitle: 'Liability', amount: row.closing_balance })),
      ...(data?.balanceSheet?.equityRows || []).map((row) => ({ title: row.ledger_name, subtitle: 'Equity / Capital', amount: row.closing_balance })),
      { title: 'Net Profit', subtitle: 'Current period', amount: data?.balanceSheet?.netProfit }
    ];
    if (view === 'transfers') return transfers.map((row) => ({ title: `${row.transfer_no} · ${row.transfer_type}`, subtitle: `${row.transfer_date} · ${row.from_branch_name || '—'} → ${row.to_branch_name || '—'} · ${row.approval_status}`, amount: row.amount }));
    if (view === 'cash_tally') return (cashInfo?.history || []).map((row) => ({ title: `${row.tally_date || row.entry_date || 'Cash tally'} · ${row.branch_name || ''}`, subtitle: `Status: ${row.status || 'Recorded'}`, amount: row.physical_cash ?? row.counted_amount ?? row.system_cash_balance }));
    return [];
  };

  if (loading && !data) return <View style={styles.center}><ActivityIndicator size="large" color={COLORS.primary} /></View>;
  const currentView = VIEWS.find(([key]) => key === view)?.[1] || 'Accounts';
  const rows = rowsForView();

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
      <Text style={styles.title}>Accounts</Text>
      <Text style={styles.subtitle}>CRM accounting books and balances from the shared database.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.navScroll}>
        {VIEWS.map(([key, label]) => <TouchableOpacity key={key} style={[styles.chip, view === key && styles.chipActive]} onPress={() => setView(key)}><Text style={[styles.chipText, view === key && styles.chipTextActive]}>{label}</Text></TouchableOpacity>)}
      </ScrollView>
      {error ? <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
      {view === 'overview' ? (
        <>
          <View style={styles.balanceGrid}>
            {(data?.cashBank || []).map((account) => <View key={account.ledger_code} style={styles.balanceCard}><Text style={styles.balanceName}>{account.ledger_name}</Text><Text style={styles.balanceCode}>{account.ledger_code}</Text><Text style={styles.balanceAmount}>{formatINR(account.current_balance)}</Text></View>)}
          </View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Accounting Checks</Text><Row title="Trial Balance" subtitle={data?.accountingChecks?.trialBalanceBalanced ? 'Balanced' : 'Difference found'} amount={data?.accountingChecks?.trialBalanceDifference} /><Row title="Balance Sheet" subtitle={data?.accountingChecks?.balanceSheetBalanced ? 'Balanced' : 'Difference found'} amount={data?.accountingChecks?.balanceSheetDifference} /><Row title="Net Profit" subtitle="Current books" amount={data?.profitLoss?.netProfit} /></View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Recent Day Book Entries</Text>{(data?.dayBook || []).slice(0, 8).map((row, idx) => <Row key={`db-${row.id || idx}`} title={`${row.voucher_no} · ${row.source_type || 'Entry'}`} subtitle={`${row.entry_date} · ${row.narration || ''}`} amount={row.net_cash_out ?? row.sanctioned_amount} />)}</View>
        </>
      ) : view === 'cash_tally' ? (
        <View style={styles.card}><Text style={styles.sectionTitle}>Cash Denomination Tally</Text><Text style={styles.helper}>System cash balance: {formatINR(cashInfo?.systemCashBalance)}</Text>{rows.length ? rows.map((row, idx) => <Row key={`ct-${idx}`} {...row} />) : <Text style={styles.empty}>No cash tally history found.</Text>}</View>
      ) : (
        <View style={styles.card}><Text style={styles.sectionTitle}>{currentView}</Text>{rows.length ? rows.map((row, idx) => <Row key={`${view}-${idx}`} {...row} />) : <Text style={styles.empty}>No {currentView.toLowerCase()} records found.</Text>}</View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg }, content: { padding: 14, paddingBottom: 28 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.bg },
  title: { color: COLORS.slate900, fontSize: 22, fontWeight: '800' }, subtitle: { color: COLORS.slate500, fontSize: 12, marginTop: 4, marginBottom: 12 }, navScroll: { marginBottom: 10 }, chip: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 8, marginRight: 7 }, chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary }, chipText: { color: COLORS.slate700, fontSize: 11, fontWeight: '700' }, chipTextActive: { color: COLORS.white },
  errorBox: { backgroundColor: COLORS.roseSoft, borderRadius: 9, padding: 10, marginBottom: 10 }, errorText: { color: COLORS.rose, fontSize: 12, fontWeight: '600' }, balanceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 10 }, balanceCard: { width: '48.5%', backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderTopWidth: 3, borderTopColor: COLORS.primary, borderRadius: 11, padding: 11 }, balanceName: { color: COLORS.slate700, fontSize: 11, fontWeight: '700' }, balanceCode: { color: COLORS.slate500, fontSize: 10, marginTop: 3 }, balanceAmount: { color: COLORS.slate900, fontSize: 15, fontWeight: '800', marginTop: 9 },
  card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, padding: 12, marginBottom: 10 }, sectionTitle: { color: COLORS.slate900, fontSize: 14, fontWeight: '800', marginBottom: 4 }, row: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, rowText: { flex: 1, paddingRight: 8 }, rowTitle: { color: COLORS.slate900, fontSize: 12, fontWeight: '700' }, rowSubtitle: { color: COLORS.slate500, fontSize: 10, marginTop: 3 }, amountWrap: { alignItems: 'flex-end' }, amount: { color: COLORS.primary, fontSize: 12, fontWeight: '800' }, empty: { color: COLORS.slate500, fontSize: 12, textAlign: 'center', paddingVertical: 16 }, helper: { color: COLORS.slate500, fontSize: 11, marginTop: 8 }
});
