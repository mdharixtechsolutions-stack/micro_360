import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../config/api';
import { COLORS, formatINR } from '../../utils/theme';

const MASTER_TYPES = [
  ['LOCATIONS', 'Location / Center Master'], ['GROUPS', 'Group Master'], ['SCHEMES', 'Scheme Master']
];
const EMPTY_FORM = {
  locationCode: '', locationName: '', branchId: '', city: '', district: '', state: '', pincode: '',
  groupCode: '', groupName: '', locationId: '', membersCount: '5', collectionType: 'WEEKLY', collectionDay: 'Monday', meetingPlace: '', grtStage: 'GRT_1',
  schemeCode: '', schemeName: '', loanType: 'INDIVIDUAL', interestType: 'FLAT', interestMethod: 'POST', frequency: 'WEEKLY', loanAmount: '10000', interestRate: '18', totalTerms: '12', processingFees: '200', insuranceFees: '100', extraFees: '0', savingsEnabled: false, savingsAmount: '0', latePenaltyPct: '2', preclosureChargePct: '2', status: 'ACTIVE'
};

export default function MasterScreen({ route }) {
  const { hasPermission } = useAuth();
  const [type, setType] = useState(route?.params?.masterType || 'LOCATIONS');
  const [locations, setLocations] = useState([]);
  const [groups, setGroups] = useState([]);
  const [schemes, setSchemes] = useState([]);
  const [branches, setBranches] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState('');
  const [staffSwitchGroup, setStaffSwitchGroup] = useState(null);
  const [staffSwitchId, setStaffSwitchId] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);

  const load = useCallback(async () => {
    setError('');
    try {
      const [locationRows, groupRows, schemeRows, branchRows, activeStaff] = await Promise.all([
        apiFetch('/master/locations'), apiFetch('/master/groups'), apiFetch('/master/schemes'), apiFetch('/master/branches'), apiFetch('/staff/options')
      ]);
      setLocations(Array.isArray(locationRows) ? locationRows : []);
      setGroups(Array.isArray(groupRows) ? groupRows : []);
      setSchemes(Array.isArray(schemeRows) ? schemeRows : []);
      setBranches(Array.isArray(branchRows) ? branchRows : []);
      setStaffOptions(Array.isArray(activeStaff) ? activeStaff : []);
    } catch (err) { setError(err.message || 'Unable to load CRM master data.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  const routeType = route?.params?.masterType;
  React.useEffect(() => { if (routeType) setType(routeType); }, [routeType]);
  const title = MASTER_TYPES.find(([key]) => key === type)?.[1] || 'Master';
  const filteredRows = useMemo(() => {
    const rows = type === 'LOCATIONS' ? locations : type === 'GROUPS' ? groups : schemes;
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => Object.values(row).some((value) => String(value ?? '').toLowerCase().includes(q)));
  }, [type, locations, groups, schemes, query]);

  const create = () => { setForm({ ...EMPTY_FORM, branchId: branches[0]?.id ? String(branches[0].id) : '', locationId: locations[0]?.id ? String(locations[0].id) : '' }); setError(''); setOpen(true); };
  const save = async () => {
    setSaving(true); setError('');
    try {
      if (type === 'LOCATIONS') {
        await apiFetch('/master/locations', { method: 'POST', body: JSON.stringify({ ...form, branchId: form.branchId ? Number(form.branchId) : null }) });
      } else if (type === 'GROUPS') {
        if (!form.locationId) throw new Error('Select a location / center.');
        const location = locations.find((row) => String(row.id) === String(form.locationId));
        await apiFetch('/master/groups', { method: 'POST', body: JSON.stringify({ ...form, membersCount: Number(form.membersCount || 0), locationId: Number(form.locationId), branchId: Number(location?.branch_id || form.branchId || 0) }) });
      } else {
        await apiFetch('/master/schemes', { method: 'POST', body: JSON.stringify({ ...form, loanAmount: Number(form.loanAmount), interestRate: Number(form.interestRate), totalTerms: Number(form.totalTerms), processingFees: Number(form.processingFees), insuranceFees: Number(form.insuranceFees), extraFees: Number(form.extraFees), savingsAmount: Number(form.savingsAmount), latePenaltyPct: Number(form.latePenaltyPct), preclosureChargePct: Number(form.preclosureChargePct) }) });
      }
      setOpen(false); await load();
    } catch (err) { setError(err.message || `Unable to create ${title.toLowerCase()}.`); }
    finally { setSaving(false); }
  };

  const saveStaffSwitch = async () => {
    if (!staffSwitchGroup) return;
    setSaving(true); setError('');
    try {
      await apiFetch(`/master/groups/${staffSwitchGroup.id}/staff`, { method: 'PUT', body: JSON.stringify({ staffId: staffSwitchId ? Number(staffSwitchId) : null }) });
      setStaffSwitchGroup(null); await load();
    } catch (err) { setError(err.message || 'Unable to switch the handling employee.'); }
    finally { setSaving(false); }
  };

  const field = (label, key, keyboardType = 'default', placeholder = '') => (
    <View style={styles.field} key={key}><Text style={styles.label}>{label}</Text><TextInput style={styles.input} value={String(form[key] ?? '')} keyboardType={keyboardType} placeholder={placeholder} onChangeText={(value) => setForm((prev) => ({ ...prev, [key]: value }))} /></View>
  );
  const select = (label, key, value, kind) => <TouchableOpacity style={styles.selector} key={key} onPress={() => setPicker(kind)}><Text style={styles.label}>{label}</Text><Text style={styles.selectorValue}>{value || 'Select'}</Text></TouchableOpacity>;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>CRM master records, shared with the web app through the same APIs.</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroll}>
          {MASTER_TYPES.map(([key, label]) => <TouchableOpacity key={key} style={[styles.tab, type === key && styles.tabActive]} onPress={() => { setType(key); setQuery(''); }}><Text style={[styles.tabText, type === key && styles.tabTextActive]}>{label}</Text></TouchableOpacity>)}
        </ScrollView>
        {hasPermission('master', 'create') ? <TouchableOpacity style={styles.createButton} onPress={create}><Text style={styles.createText}>＋ Create {type === 'LOCATIONS' ? 'Location' : type === 'GROUPS' ? 'Group' : 'Scheme'}</Text></TouchableOpacity> : null}
        <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder={`Search ${title.toLowerCase()}...`} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {loading ? <ActivityIndicator style={styles.loader} size="large" color={COLORS.primary} /> : filteredRows.length === 0 ? <Text style={styles.empty}>No {title.toLowerCase()} records found.</Text> : filteredRows.map((row) => {
          if (type === 'LOCATIONS') return <View key={row.id} style={styles.card}><View style={styles.cardTop}><Text style={styles.name}>{row.location_name}</Text><Text style={styles.status}>{row.status}</Text></View><Text style={styles.meta}>{row.location_code} · {row.branch_name || 'No branch'}</Text><Text style={styles.meta}>{[row.city, row.district, row.state, row.pincode].filter(Boolean).join(' · ')}</Text></View>;
          if (type === 'GROUPS') return <View key={row.id} style={styles.card}><View style={styles.cardTop}><Text style={styles.name}>{row.group_name}</Text><Text style={styles.status}>{row.status}</Text></View><Text style={styles.meta}>{row.group_code} · {row.branch_name || 'No branch'} · {row.location_name || ''}</Text><Text style={styles.meta}>{row.collection_type} · {row.collection_day} · {row.active_member_count || row.members_count || 0} members</Text><Text style={styles.meta}>GRT: {row.grt_stage || 'GRT_1'} · Officer: {row.staff_name || 'Not assigned'}</Text>{hasPermission('master', 'edit') ? <TouchableOpacity style={styles.editButton} onPress={() => { setStaffSwitchGroup(row); setStaffSwitchId(row.staff_id ? String(row.staff_id) : ''); setError(''); }}><Text style={styles.scopeAction}>Switch employee</Text></TouchableOpacity> : null}</View>;
          return <View key={row.id} style={styles.card}><View style={styles.cardTop}><Text style={styles.name}>{row.scheme_name}</Text><Text style={styles.status}>{row.status}</Text></View><Text style={styles.meta}>{row.scheme_code} · {row.loan_type} · {row.installment_frequency}</Text><Text style={styles.meta}>Principal {formatINR(row.loan_amount || row.min_amount)} · Rate {row.interest_rate}% · {row.tenure} terms</Text><Text style={styles.meta}>Fees {formatINR(Number(row.processing_fees || 0) + Number(row.insurance_fees || 0) + Number(row.extra_fees || 0))} · EMI schedule: {row.schedule_rows_count || 0} terms</Text></View>;
        })}
      </ScrollView>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={styles.modalPage}><View style={styles.modalHeader}><Text style={styles.modalTitle}>Create {type === 'LOCATIONS' ? 'Location / Center' : type === 'GROUPS' ? 'Group' : 'Scheme'}</Text><TouchableOpacity onPress={() => setOpen(false)}><Text style={styles.close}>Close</Text></TouchableOpacity></View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            {type === 'LOCATIONS' ? <>
              {select('Branch', 'branchId', branches.find((item) => String(item.id) === String(form.branchId))?.branch_name, 'branch')}
              {field('Location name *', 'locationName')}{field('City *', 'city')}{field('District *', 'district')}{field('State *', 'state')}{field('Pincode *', 'pincode', 'number-pad')}
            </> : type === 'GROUPS' ? <>
              {field('Group name *', 'groupName')}{select('Location / Center *', 'locationId', locations.find((item) => String(item.id) === String(form.locationId))?.location_name, 'location')}
              {field('Expected member count', 'membersCount', 'number-pad')}{select('Collection frequency', 'collectionType', form.collectionType, 'collectionType')}{select('Collection day', 'collectionDay', form.collectionDay, 'day')}{field('Meeting place', 'meetingPlace')}{select('GRT stage', 'grtStage', form.grtStage, 'grt')}
            </> : <>
              {field('Scheme name *', 'schemeName')}{select('Loan type', 'loanType', form.loanType, 'loanType')}{field('Principal amount *', 'loanAmount', 'decimal-pad')}{field('Interest rate (%)', 'interestRate', 'decimal-pad')}{field('Tenure (terms) *', 'totalTerms', 'number-pad')}{select('Frequency', 'frequency', form.frequency, 'frequency')}{select('Interest type', 'interestType', form.interestType, 'interestType')}{field('Processing fees', 'processingFees', 'decimal-pad')}{field('Insurance fees', 'insuranceFees', 'decimal-pad')}{field('Extra fees', 'extraFees', 'decimal-pad')}
            </>}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <TouchableOpacity disabled={saving} style={[styles.createButton, saving && styles.disabled]} onPress={save}>{saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.createText}>Save to CRM</Text>}</TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
      <Modal visible={Boolean(staffSwitchGroup)} animationType="slide" transparent onRequestClose={() => setStaffSwitchGroup(null)}>
        <View style={styles.overlay}><View style={styles.pickerPanel}><Text style={styles.modalTitle}>Switch employee · {staffSwitchGroup?.group_code}</Text><Text style={styles.label}>Current: {staffSwitchGroup?.staff_name || 'Unassigned'}</Text><ScrollView>{staffOptions.map((person) => <TouchableOpacity key={person.id} style={styles.option} onPress={() => setStaffSwitchId(String(person.id))}><Text style={[styles.optionText, String(person.id) === staffSwitchId && { color: COLORS.primary }]}>{String(person.id) === staffSwitchId ? '✓ ' : ''}{person.full_name} ({person.employee_code})</Text></TouchableOpacity>)}</ScrollView><TouchableOpacity style={styles.option} onPress={() => setStaffSwitchId('')}><Text style={[styles.optionText, !staffSwitchId && { color: COLORS.primary }]}>Unassigned</Text></TouchableOpacity>{error ? <Text style={styles.error}>{error}</Text> : null}<View style={styles.matrixButtons}><TouchableOpacity style={styles.cancel} onPress={() => setStaffSwitchGroup(null)}><Text style={styles.close}>Cancel</Text></TouchableOpacity><TouchableOpacity disabled={saving} style={[styles.createButton, saving && styles.disabled]} onPress={saveStaffSwitch}><Text style={styles.createText}>{saving ? 'Saving...' : 'Save Employee'}</Text></TouchableOpacity></View></View></View>
      </Modal>
      <Modal visible={Boolean(picker)} transparent animationType="slide" onRequestClose={() => setPicker('')}>
        <View style={styles.overlay}><View style={styles.pickerPanel}><Text style={styles.modalTitle}>Select {picker}</Text><ScrollView>{(picker === 'branch' ? branches : picker === 'location' ? locations : picker === 'frequency' || picker === 'collectionType' ? ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'] : picker === 'day' ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] : picker === 'grt' ? ['GRT_1', 'GRT_2', 'GRT_3', 'GRT_DONE'] : picker === 'loanType' ? ['GROUP', 'INDIVIDUAL'] : ['FLAT', 'REDUCING']).map((item) => {
          const id = typeof item === 'object' ? item.id : item;
          const label = typeof item === 'object' ? (picker === 'branch' ? item.branch_name : item.location_name) : item;
          const key = picker === 'branch' ? 'branchId' : picker === 'location' ? 'locationId' : picker === 'collectionType' ? 'collectionType' : picker === 'frequency' ? 'frequency' : picker === 'day' ? 'collectionDay' : picker === 'grt' ? 'grtStage' : picker === 'loanType' ? 'loanType' : 'interestType';
          return <TouchableOpacity key={id} style={styles.option} onPress={() => { const update = { [key]: String(id) }; if (picker === 'location') { const loc = locations.find((row) => String(row.id) === String(id)); if (loc?.branch_id) update.branchId = String(loc.branch_id); } setForm((prev) => ({ ...prev, ...update })); setPicker(''); }}><Text style={styles.optionText}>{label}</Text></TouchableOpacity>;
        })}</ScrollView><TouchableOpacity style={styles.cancel} onPress={() => setPicker('')}><Text style={styles.close}>Cancel</Text></TouchableOpacity></View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.bg }, content: { padding: 14, paddingBottom: 28 }, title: { color: COLORS.slate900, fontSize: 22, fontWeight: '800' }, subtitle: { color: COLORS.slate500, fontSize: 12, marginTop: 4, marginBottom: 12 }, tabScroll: { marginBottom: 10 }, tab: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 8, marginRight: 7 }, tabActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary }, tabText: { color: COLORS.slate700, fontSize: 11, fontWeight: '700' }, tabTextActive: { color: COLORS.white }, createButton: { backgroundColor: COLORS.primary, borderRadius: 10, padding: 12, alignItems: 'center', marginBottom: 9 }, createText: { color: COLORS.white, fontSize: 13, fontWeight: '800' }, search: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9, marginBottom: 9, color: COLORS.slate900 }, error: { color: COLORS.rose, backgroundColor: COLORS.roseSoft, padding: 9, borderRadius: 8, marginBottom: 9, fontSize: 12 }, loader: { marginTop: 25 }, empty: { color: COLORS.slate500, textAlign: 'center', padding: 20 }, card: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 11, padding: 12, marginBottom: 9 }, cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, name: { color: COLORS.slate900, fontSize: 14, fontWeight: '800', flex: 1 }, status: { color: COLORS.emerald, backgroundColor: COLORS.emeraldSoft, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, overflow: 'hidden', fontSize: 9, fontWeight: '800' }, meta: { color: COLORS.slate500, fontSize: 10, marginTop: 4 }, editButton: { alignSelf: 'flex-start', marginTop: 9, paddingVertical: 5, paddingHorizontal: 9, borderWidth: 1, borderColor: COLORS.primary, borderRadius: 7 }, scopeAction: { color: COLORS.primary, fontSize: 10, fontWeight: '700' },
  modalPage: { flex: 1, backgroundColor: COLORS.bg }, modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: COLORS.surface, borderBottomWidth: 1, borderColor: COLORS.border }, modalTitle: { color: COLORS.slate900, fontSize: 17, fontWeight: '800', flex: 1 }, close: { color: COLORS.primary, fontWeight: '700' }, modalBody: { padding: 16, paddingBottom: 30 }, field: { marginBottom: 8 }, label: { color: COLORS.slate700, fontSize: 11, fontWeight: '700', marginBottom: 4 }, input: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: COLORS.slate900 }, selector: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, padding: 10, marginBottom: 8 }, selectorValue: { color: COLORS.slate900, fontSize: 12, marginTop: 3 }, disabled: { opacity: 0.6 }, overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007' }, pickerPanel: { maxHeight: '75%', backgroundColor: COLORS.surface, padding: 16, borderTopLeftRadius: 15, borderTopRightRadius: 15 }, option: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: COLORS.border }, optionText: { color: COLORS.slate900, fontSize: 13, fontWeight: '600' }, cancel: { alignItems: 'center', padding: 12 }
});
