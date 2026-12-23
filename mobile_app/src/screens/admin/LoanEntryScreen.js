import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Modal, RefreshControl, ScrollView, StyleSheet, Text,
  TextInput, TouchableOpacity, View
} from 'react-native';
import { apiFetch } from '../../config/api';
import { COLORS, formatINR, todayISO } from '../../utils/theme';

const FREQUENCIES = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'MONTHLY_REDUCING'];

function Choice({ label, value, onPress }) {
  return (
    <TouchableOpacity style={styles.choice} onPress={onPress}>
      <Text style={styles.inputLabel}>{label}</Text>
      <Text style={styles.choiceValue}>{value || 'Select'}</Text>
    </TouchableOpacity>
  );
}

export default function LoanEntryScreen({ route }) {
  const [category, setCategory] = useState(route?.params?.category || 'GROUP');
  const [loans, setLoans] = useState([]);
  const [groups, setGroups] = useState([]);
  const [schemes, setSchemes] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [members, setMembers] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [frequency, setFrequency] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [choiceKind, setChoiceKind] = useState('');
  const [groupId, setGroupId] = useState(null);
  const [schemeId, setSchemeId] = useState(null);
  const [customerId, setCustomerId] = useState(null);
  const [loanDate, setLoanDate] = useState(todayISO());
  const [loanAmount, setLoanAmount] = useState('');
  const [memberAmounts, setMemberAmounts] = useState({});
  const [individualFrequency, setIndividualFrequency] = useState('WEEKLY');
  const [interestRate, setInterestRate] = useState('18');
  const [tenure, setTenure] = useState('12');

  const loadLoans = useCallback(async () => {
    try {
      setError('');
      const rows = await apiFetch(`/loans?category=${category}`);
      setLoans(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err.message || 'Could not load loans.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [category]);

  useEffect(() => { loadLoans(); }, [loadLoans]);

  useEffect(() => {
    if (route?.params?.category) setCategory(route.params.category);
  }, [route?.params?.category]);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch('/master/groups'),
      apiFetch('/master/schemes'),
      apiFetch(`/customers?loanType=${category}`)
    ]).then(([groupRows, schemeRows, customerRows]) => {
      if (!active) return;
      setGroups(Array.isArray(groupRows) ? groupRows : []);
      setSchemes(Array.isArray(schemeRows) ? schemeRows : []);
      setCustomers(Array.isArray(customerRows) ? customerRows : []);
    }).catch((err) => { if (active) setError(err.message || 'Could not load loan setup data.'); });
    return () => { active = false; };
  }, [category]);

  const filteredLoans = useMemo(() => loans.filter((loan) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || [loan.loan_no, loan.customer_name, loan.group_name, loan.staff_name]
      .some((value) => String(value || '').toLowerCase().includes(query));
    return matchesSearch && (!status || String(loan.loan_status).toUpperCase() === status)
      && (!frequency || String(loan.installment_frequency).toUpperCase() === frequency);
  }), [loans, search, status, frequency]);

  const selectedGroup = groups.find((group) => String(group.id) === String(groupId));
  const selectedScheme = schemes.find((scheme) => String(scheme.id) === String(schemeId));
  const selectedCustomer = customers.find((customer) => String(customer.id) === String(customerId));

  const openCreate = () => {
    setGroupId(null); setSchemeId(null); setCustomerId(null); setMembers([]);
    setMemberAmounts({}); setLoanDate(todayISO()); setLoanAmount(''); setError(''); setNotice('');
    setCreateOpen(true);
  };

  const chooseGroup = async (group) => {
    setGroupId(group.id); setChoiceKind(''); setMembers([]); setMemberAmounts({});
    try {
      const rows = await apiFetch(`/master/groups/${group.id}/members`);
      const activeRows = Array.isArray(rows) ? rows.filter((row) => row.membership_status === 'ACTIVE' && row.status !== 'INACTIVE') : [];
      setMembers(activeRows);
    } catch (err) { setError(err.message || 'Could not load group members.'); }
  };

  const submitLoan = async () => {
    setError(''); setSaving(true);
    try {
      if (!loanDate) throw new Error('Loan date is required.');
      if (!schemeId) throw new Error('Select a loan scheme.');
      if (category === 'GROUP') {
        if (!groupId) throw new Error('Select a group.');
        const allocation = members.map((member) => ({ customerId: member.id, loanAmount: Number(memberAmounts[member.id] || 0) }))
          .filter((member) => member.loanAmount > 0);
        if (!allocation.length) throw new Error('Enter a positive loan amount for at least one active group member.');
        await apiFetch('/loans/group', { method: 'POST', body: JSON.stringify({ groupId, schemeId, loanDate, members: allocation }) });
      } else {
        if (!customerId) throw new Error('Select an individual customer.');
        if (Number(loanAmount) <= 0) throw new Error('Enter a positive loan amount.');
        await apiFetch('/loans/individual', {
          method: 'POST',
          body: JSON.stringify({ customerId, schemeBased: true, schemeId, loanDate, loanAmount: Number(loanAmount),
            installmentFrequency: individualFrequency, interestRate: Number(interestRate), tenure: Number(tenure) })
        });
      }
      setCreateOpen(false); setNotice('Loan submitted. Approval status and loan schedule are managed by the CRM backend.');
      await loadLoans();
    } catch (err) { setError(err.message || 'Could not create loan.'); }
    finally { setSaving(false); }
  };

  const selectionItems = choiceKind === 'group' ? groups
    : choiceKind === 'scheme' ? schemes
      : choiceKind === 'customer' ? customers : [];
  const selectionTitle = choiceKind === 'group' ? 'Select group' : choiceKind === 'scheme' ? 'Select scheme' : 'Select customer';
  const selectionLabel = (item) => choiceKind === 'group'
    ? `${item.group_name} · ${item.branch_name || ''}`
    : choiceKind === 'scheme' ? `${item.scheme_name} · ${item.installment_frequency || ''}`
      : `${item.full_name} · ${item.customer_code || item.mobile || ''}`;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadLoans(); }} />}>
        <Text style={styles.title}>Loan Entry</Text>
        <Text style={styles.subtitle}>Group and individual loans use the CRM loan API and shared database.</Text>

        <View style={styles.switcher}>
          {['GROUP', 'INDIVIDUAL'].map((item) => (
            <TouchableOpacity key={item} style={[styles.switchButton, category === item && styles.switchActive]} onPress={() => { setCategory(item); setStatus(''); setFrequency(''); }}>
              <Text style={[styles.switchText, category === item && styles.switchTextActive]}>{item === 'GROUP' ? 'Group Loan' : 'Individual Loan'}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity style={styles.createButton} onPress={openCreate}><Text style={styles.createText}>＋ Create {category === 'GROUP' ? 'Group' : 'Individual'} Loan</Text></TouchableOpacity>
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}

        <TextInput value={search} onChangeText={setSearch} placeholder="Search loan, customer, group or officer" style={styles.search} />
        <View style={styles.filters}>
          {['', 'ACTIVE', 'CLOSED', 'PENDING', 'REJECTED'].map((item) => (
            <TouchableOpacity key={item || 'ALL'} onPress={() => setStatus(item)} style={[styles.filter, status === item && styles.filterActive]}>
              <Text style={[styles.filterText, status === item && styles.filterTextActive]}>{item || 'All status'}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {['', ...FREQUENCIES].map((item) => (
            <TouchableOpacity key={item || 'ALL_FREQ'} onPress={() => setFrequency(item)} style={[styles.filter, frequency === item && styles.filterActive]}>
              <Text style={[styles.filterText, frequency === item && styles.filterTextActive]}>{item || 'All frequency'}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.count}>{filteredLoans.length} loans</Text>
        {loading ? <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} /> : filteredLoans.length === 0 ? (
          <View style={styles.empty}><Text style={styles.emptyText}>No {category === 'GROUP' ? 'group' : 'individual'} loans found.</Text></View>
        ) : filteredLoans.map((loan) => (
          <View key={loan.id} style={styles.loanCard}>
            <View style={styles.cardTop}><Text style={styles.loanNo}>{loan.loan_no}</Text><Text style={styles.status}>{loan.loan_status || loan.approval_status}</Text></View>
            <Text style={styles.customer}>{category === 'GROUP' ? loan.group_name : loan.customer_name}</Text>
            <Text style={styles.meta}>{loan.scheme_name} · {loan.staff_name || 'No officer'}</Text>
            <View style={styles.loanMetrics}>
              <View><Text style={styles.metricLabel}>Principal</Text><Text style={styles.metric}>{formatINR(loan.principal_amount)}</Text></View>
              <View><Text style={styles.metricLabel}>EMI</Text><Text style={styles.metric}>{formatINR(loan.installment_amount)}</Text></View>
              <View><Text style={styles.metricLabel}>Total Due</Text><Text style={styles.metric}>{formatINR(loan.total_due)}</Text></View>
            </View>
            <Text style={styles.meta}>Paid {formatINR(loan.paid_due)} · Non-paid {formatINR(loan.non_paid_due)} · {loan.due_count_paid || 0}/{loan.due_count_total || loan.tenure} dues</Text>
          </View>
        ))}
      </ScrollView>

      <Modal visible={createOpen} animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <View style={styles.modalPage}>
          <View style={styles.modalHeader}><Text style={styles.modalTitle}>Create {category === 'GROUP' ? 'Group' : 'Individual'} Loan</Text><TouchableOpacity onPress={() => setCreateOpen(false)}><Text style={styles.close}>Close</Text></TouchableOpacity></View>
          <ScrollView contentContainerStyle={styles.modalContent}>
            <Text style={styles.helper}>CRM validations, loan calculations, approval workflow, and database writes are handled by the same API.</Text>
            {category === 'GROUP' ? <Choice label="Group" value={selectedGroup ? `${selectedGroup.group_name} · ${selectedGroup.grt_stage || 'GRT'}` : ''} onPress={() => setChoiceKind('group')} /> : (
              <Choice label="Customer" value={selectedCustomer ? `${selectedCustomer.full_name} · ${selectedCustomer.mobile || ''}` : ''} onPress={() => setChoiceKind('customer')} />
            )}
            <Choice label="Scheme" value={selectedScheme ? selectedScheme.scheme_name : ''} onPress={() => setChoiceKind('scheme')} />
            <Text style={styles.inputLabel}>Loan date (YYYY-MM-DD)</Text>
            <TextInput value={loanDate} onChangeText={setLoanDate} style={styles.input} placeholder="YYYY-MM-DD" />
            {category === 'GROUP' ? members.map((member) => (
              <View key={member.id} style={styles.memberRow}>
                <Text style={styles.memberName}>{member.full_name} · {member.mobile || ''}</Text>
                <TextInput value={memberAmounts[member.id] || ''} onChangeText={(value) => setMemberAmounts((prev) => ({ ...prev, [member.id]: value }))} style={styles.amountInput} keyboardType="decimal-pad" placeholder="Loan amount" />
              </View>
            )) : (
              <>
                <Text style={styles.inputLabel}>Loan amount</Text>
                <TextInput value={loanAmount} onChangeText={setLoanAmount} style={styles.input} keyboardType="decimal-pad" placeholder="Principal amount" />
                <Text style={styles.inputLabel}>Installment frequency</Text>
                <View style={styles.filters}>{['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].map((item) => <TouchableOpacity key={item} style={[styles.filter, individualFrequency === item && styles.filterActive]} onPress={() => setIndividualFrequency(item)}><Text style={[styles.filterText, individualFrequency === item && styles.filterTextActive]}>{item}</Text></TouchableOpacity>)}</View>
                <Text style={styles.inputLabel}>Interest rate (%)</Text><TextInput value={interestRate} onChangeText={setInterestRate} style={styles.input} keyboardType="decimal-pad" />
                <Text style={styles.inputLabel}>Tenure (installments)</Text><TextInput value={tenure} onChangeText={setTenure} style={styles.input} keyboardType="number-pad" />
              </>
            )}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <TouchableOpacity disabled={saving} style={[styles.createButton, saving && styles.disabled]} onPress={submitLoan}>
              {saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.createText}>Submit Loan</Text>}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={Boolean(choiceKind)} transparent animationType="slide" onRequestClose={() => setChoiceKind('')}>
        <View style={styles.choiceOverlay}><View style={styles.choicePanel}><Text style={styles.modalTitle}>{selectionTitle}</Text><ScrollView>
          {selectionItems.map((item) => <TouchableOpacity key={item.id} style={styles.choiceItem} onPress={() => {
            if (choiceKind === 'group') chooseGroup(item);
            else if (choiceKind === 'scheme') { setSchemeId(item.id); setChoiceKind(''); if (item.interest_rate != null) setInterestRate(String(item.interest_rate)); if (item.tenure != null) setTenure(String(item.tenure)); if (item.installment_frequency) setIndividualFrequency(item.installment_frequency); }
            else { setCustomerId(item.id); setChoiceKind(''); }
          }}><Text style={styles.choiceValue}>{selectionLabel(item)}</Text></TouchableOpacity>)}
          {!selectionItems.length ? <Text style={styles.helper}>No records available for this selection.</Text> : null}
        </ScrollView><TouchableOpacity onPress={() => setChoiceKind('')} style={styles.cancelChoice}><Text style={styles.close}>Cancel</Text></TouchableOpacity></View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg }, content: { padding: 14, paddingBottom: 30 },
  title: { color: COLORS.slate900, fontSize: 22, fontWeight: '800' }, subtitle: { color: COLORS.slate500, marginTop: 4, marginBottom: 14, fontSize: 12 },
  switcher: { flexDirection: 'row', backgroundColor: COLORS.surface, borderRadius: 12, padding: 4, borderWidth: 1, borderColor: COLORS.border, marginBottom: 12 },
  switchButton: { flex: 1, padding: 10, alignItems: 'center', borderRadius: 9 }, switchActive: { backgroundColor: COLORS.primary }, switchText: { fontSize: 12, fontWeight: '700', color: COLORS.slate700 }, switchTextActive: { color: COLORS.white },
  createButton: { backgroundColor: COLORS.primary, borderRadius: 11, padding: 13, alignItems: 'center', marginBottom: 12 }, createText: { color: COLORS.white, fontWeight: '800', fontSize: 14 },
  notice: { color: COLORS.emerald, backgroundColor: COLORS.emeraldSoft, padding: 10, borderRadius: 9, marginBottom: 10, fontSize: 12 }, error: { color: COLORS.rose, backgroundColor: COLORS.roseSoft, padding: 10, borderRadius: 9, marginBottom: 10, fontSize: 12 },
  search: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8, color: COLORS.slate900 }, filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }, filter: { borderWidth: 1, borderColor: COLORS.border, paddingVertical: 7, paddingHorizontal: 9, borderRadius: 9, backgroundColor: COLORS.surface }, filterActive: { backgroundColor: COLORS.indigoSoft, borderColor: COLORS.indigo }, filterText: { color: COLORS.slate700, fontSize: 10, fontWeight: '600' }, filterTextActive: { color: COLORS.indigo }, count: { textAlign: 'right', color: COLORS.slate500, fontSize: 12, marginBottom: 8 },
  loader: { marginTop: 24 }, empty: { padding: 22, backgroundColor: COLORS.surface, borderRadius: 12, alignItems: 'center' }, emptyText: { color: COLORS.slate500 }, loanCard: { backgroundColor: COLORS.surface, padding: 13, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, marginBottom: 9 }, cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, loanNo: { color: COLORS.primary, fontWeight: '800', fontSize: 14 }, status: { color: COLORS.indigo, backgroundColor: COLORS.indigoSoft, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7, fontSize: 10, fontWeight: '700' }, customer: { color: COLORS.slate900, fontSize: 14, fontWeight: '700', marginTop: 7 }, meta: { color: COLORS.slate500, fontSize: 10, marginTop: 4 }, loanMetrics: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: COLORS.border, marginTop: 9, paddingTop: 8 }, metricLabel: { color: COLORS.slate500, fontSize: 9 }, metric: { color: COLORS.slate900, fontWeight: '700', fontSize: 11, marginTop: 2 },
  modalPage: { flex: 1, backgroundColor: COLORS.bg }, modalHeader: { backgroundColor: COLORS.surface, padding: 16, borderBottomWidth: 1, borderColor: COLORS.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, modalTitle: { color: COLORS.slate900, fontSize: 18, fontWeight: '800', flex: 1 }, close: { color: COLORS.primary, fontWeight: '700' }, modalContent: { padding: 16, paddingBottom: 32 }, helper: { color: COLORS.slate500, fontSize: 12, marginBottom: 12, lineHeight: 18 }, inputLabel: { color: COLORS.slate700, fontWeight: '700', fontSize: 11, marginTop: 10, marginBottom: 4 }, input: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 10, color: COLORS.slate900 }, choice: { backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9, marginBottom: 4 }, choiceValue: { color: COLORS.slate900, fontSize: 13, fontWeight: '600' }, memberRow: { marginTop: 10, padding: 10, backgroundColor: COLORS.surface, borderRadius: 9, borderWidth: 1, borderColor: COLORS.border }, memberName: { color: COLORS.slate900, fontWeight: '700', fontSize: 12, marginBottom: 6 }, amountInput: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, padding: 9, color: COLORS.slate900 }, disabled: { opacity: 0.6 }, choiceOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007' }, choicePanel: { backgroundColor: COLORS.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '78%', padding: 16 }, choiceItem: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: COLORS.border }, cancelChoice: { alignItems: 'center', padding: 12 }
});
