import React, { useEffect, useState } from 'react';
import {
  Users, Landmark, IndianRupee, TrendingUp, AlertTriangle, ArrowUpRight,
  Building2, UserCheck, Layers, CheckCircle2, Wallet, Banknote, Sparkles,
  CalendarClock, ShieldAlert, LayoutDashboard
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { resolveIndividualDashboardStats } from '../domain/loanMath.js';
import { getEnabledIndividualCollectionTypes, getFinanceType, isIndividualCollectionTypeEnabled } from '../domain/settingsConfig.js';
import { useLanguage } from '../utils/i18n.js';
import { buildErpHref, isModifiedClick } from '../utils/urlNav.js';
import { AlertBanner, StatusBadge } from '../components/UiPrimitives.jsx';

const COLOR_CARD_THEMES = {
  indigo: {
    card: 'bg-gradient-to-br from-indigo-50/90 via-white to-indigo-100/55 text-slate-900 border border-indigo-200 border-t-4 border-t-indigo-600 shadow-sm hover:shadow-md hover:border-indigo-300',
    icon: 'bg-indigo-100 text-indigo-700 ring-1 ring-indigo-300/70',
    title: 'text-indigo-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-indigo-100/55 border-indigo-200/80',
    splitLabel: 'text-indigo-900/70',
    splitValue: 'text-indigo-950',
    divider: 'border-indigo-100',
    link: 'text-indigo-700',
    freqBtn: 'bg-indigo-100/80 hover:bg-indigo-200/80 border-indigo-200 text-indigo-950'
  },
  slate: {
    card: 'bg-gradient-to-br from-slate-50 via-white to-slate-100/80 text-slate-900 border border-slate-300/80 border-t-4 border-t-slate-600 shadow-sm hover:shadow-md hover:border-slate-400',
    icon: 'bg-slate-200/80 text-slate-700 ring-1 ring-slate-300',
    title: 'text-slate-800',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-slate-100 border-slate-200',
    splitLabel: 'text-slate-600',
    splitValue: 'text-slate-950',
    divider: 'border-slate-200/80',
    link: 'text-slate-700',
    freqBtn: 'bg-slate-100 hover:bg-slate-200 border-slate-300/80 text-slate-900'
  },
  blue: {
    card: 'bg-gradient-to-br from-blue-50/90 via-white to-blue-100/55 text-slate-900 border border-blue-200 border-t-4 border-t-blue-600 shadow-sm hover:shadow-md hover:border-blue-300',
    icon: 'bg-blue-100 text-blue-700 ring-1 ring-blue-300/70',
    title: 'text-blue-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-blue-100/55 border-blue-200/80',
    splitLabel: 'text-blue-900/70',
    splitValue: 'text-blue-950',
    divider: 'border-blue-100',
    link: 'text-blue-700',
    freqBtn: 'bg-blue-100/80 hover:bg-blue-200/80 border-blue-200 text-blue-950'
  },
  violet: {
    card: 'bg-gradient-to-br from-violet-50/90 via-white to-violet-100/55 text-slate-900 border border-violet-200 border-t-4 border-t-violet-600 shadow-sm hover:shadow-md hover:border-violet-300',
    icon: 'bg-violet-100 text-violet-700 ring-1 ring-violet-300/70',
    title: 'text-violet-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-violet-100/55 border-violet-200/80',
    splitLabel: 'text-violet-900/70',
    splitValue: 'text-violet-950',
    divider: 'border-violet-100',
    link: 'text-violet-700',
    freqBtn: 'bg-violet-100/80 hover:bg-violet-200/80 border-violet-200 text-violet-950'
  },
  teal: {
    card: 'bg-gradient-to-br from-teal-50/90 via-white to-teal-100/55 text-slate-900 border border-teal-200 border-t-4 border-t-teal-600 shadow-sm hover:shadow-md hover:border-teal-300',
    icon: 'bg-teal-100 text-teal-700 ring-1 ring-teal-300/70',
    title: 'text-teal-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-teal-100/55 border-teal-200/80',
    splitLabel: 'text-teal-900/70',
    splitValue: 'text-teal-950',
    divider: 'border-teal-100',
    link: 'text-teal-700',
    freqBtn: 'bg-teal-100/80 hover:bg-teal-200/80 border-teal-200 text-teal-950'
  },
  emerald: {
    card: 'bg-gradient-to-br from-emerald-50/90 via-white to-emerald-100/55 text-slate-900 border border-emerald-200 border-t-4 border-t-emerald-600 shadow-sm hover:shadow-md hover:border-emerald-300',
    icon: 'bg-emerald-100 text-emerald-700 ring-1 ring-emerald-300/70',
    title: 'text-emerald-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-emerald-100/55 border-emerald-200/80',
    splitLabel: 'text-emerald-900/70',
    splitValue: 'text-emerald-950',
    divider: 'border-emerald-100',
    link: 'text-emerald-700',
    freqBtn: 'bg-emerald-100/80 hover:bg-emerald-200/80 border-emerald-200 text-emerald-950'
  },
  sky: {
    card: 'bg-gradient-to-br from-sky-50/90 via-white to-sky-100/55 text-slate-900 border border-sky-200 border-t-4 border-t-sky-600 shadow-sm hover:shadow-md hover:border-sky-300',
    icon: 'bg-sky-100 text-sky-700 ring-1 ring-sky-300/70',
    title: 'text-sky-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-sky-100/55 border-sky-200/80',
    splitLabel: 'text-sky-900/70',
    splitValue: 'text-sky-950',
    divider: 'border-sky-100',
    link: 'text-sky-700',
    freqBtn: 'bg-sky-100/80 hover:bg-sky-200/80 border-sky-200 text-sky-950'
  },
  green: {
    card: 'bg-gradient-to-br from-green-50/90 via-white to-green-100/55 text-slate-900 border border-green-200 border-t-4 border-t-green-600 shadow-sm hover:shadow-md hover:border-green-300',
    icon: 'bg-green-100 text-green-700 ring-1 ring-green-300/70',
    title: 'text-green-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-green-100/55 border-green-200/80',
    splitLabel: 'text-green-900/70',
    splitValue: 'text-green-950',
    divider: 'border-green-100',
    link: 'text-green-700',
    freqBtn: 'bg-green-100/80 hover:bg-green-200/80 border-green-200 text-green-950'
  },
  cyan: {
    card: 'bg-gradient-to-br from-cyan-50/90 via-white to-cyan-100/55 text-slate-900 border border-cyan-200 border-t-4 border-t-cyan-600 shadow-sm hover:shadow-md hover:border-cyan-300',
    icon: 'bg-cyan-100 text-cyan-700 ring-1 ring-cyan-300/70',
    title: 'text-cyan-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-cyan-100/55 border-cyan-200/80',
    splitLabel: 'text-cyan-900/70',
    splitValue: 'text-cyan-950',
    divider: 'border-cyan-100',
    link: 'text-cyan-700',
    freqBtn: 'bg-cyan-100/80 hover:bg-cyan-200/80 border-cyan-200 text-cyan-950'
  },
  amber: {
    card: 'bg-gradient-to-br from-amber-50/90 via-white to-amber-100/60 text-slate-900 border border-amber-200 border-t-4 border-t-amber-500 shadow-sm hover:shadow-md hover:border-amber-300',
    icon: 'bg-amber-100 text-amber-700 ring-1 ring-amber-300/70',
    title: 'text-amber-950/80',
    value: 'text-slate-950',
    sub: 'text-slate-600',
    splitBg: 'bg-amber-100/60 border-amber-200/80',
    splitLabel: 'text-amber-900/70',
    splitValue: 'text-amber-950',
    divider: 'border-amber-100',
    link: 'text-amber-700',
    freqBtn: 'bg-amber-100/80 hover:bg-amber-200/80 border-amber-200 text-amber-950'
  }
};

function StatCard({
  title,
  value,
  sub,
  splitRows,
  icon: Icon,
  theme = 'indigo',
  destinationLabel,
  href,
  onClick
}) {
  const th = COLOR_CARD_THEMES[theme] || COLOR_CARD_THEMES.indigo;

  return (
    <a
      href={href || '#'}
      onClick={(e) => {
        if (href && isModifiedClick(e)) return;
        e.preventDefault();
        onClick?.();
      }}
      className={`rounded-xl p-3.5 flex flex-col justify-between gap-2 cursor-pointer hover:-translate-y-0.5 transition-all group text-left focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${th.card}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-xs font-semibold leading-snug ${th.title}`}>{title}</span>
        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${th.icon}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>

      <div>
        <div className={`text-xl font-extrabold font-mono-num tracking-tight leading-tight ${th.value}`}>{value}</div>
        {sub && <div className={`text-[11px] font-medium mt-0.5 leading-tight ${th.sub}`}>{sub}</div>}
        {splitRows && (
          <div className={`mt-2 px-2.5 py-1.5 rounded-lg border grid grid-cols-2 gap-2 ${th.splitBg}`}>
            {splitRows.map((sp) => (
              <div key={sp.label} className="min-w-0">
                <span className={`text-[10px] font-medium block leading-tight ${th.splitLabel}`}>{sp.label}</span>
                <span className={`font-mono-num font-bold text-xs truncate block mt-0.5 ${th.splitValue}`}>{sp.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={`flex items-center justify-between text-[11px] font-semibold pt-1.5 border-t ${th.divider} ${th.link}`}>
        <span className="truncate">{destinationLabel}</span>
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
      </div>
    </a>
  );
}

function FrequencyBreakdownCard({
  title,
  totalCount,
  subText,
  byFreq,
  enabledFreqKeys = null,
  icon: Icon,
  theme = 'indigo',
  destinationLabel,
  href,
  onCardClick,
  onFreqClick
}) {
  const th = COLOR_CARD_THEMES[theme] || COLOR_CARD_THEMES.indigo;
  const allFreqs = [
    { key: 'DAILY', short: 'D' },
    { key: 'WEEKLY', short: 'W' },
    { key: 'BIWEEKLY', short: 'BW' },
    { key: 'MONTHLY', short: 'M' }
  ];
  const freqs = Array.isArray(enabledFreqKeys) && enabledFreqKeys.length > 0
    ? allFreqs.filter((f) => enabledFreqKeys.includes(f.key))
    : allFreqs;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onCardClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onCardClick?.();
        }
      }}
      className={`rounded-xl p-3.5 flex flex-col justify-between gap-2 cursor-pointer hover:-translate-y-0.5 transition-all group text-left focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${th.card}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-xs font-semibold leading-snug ${th.title}`}>{title}</span>
        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${th.icon}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>

      <div>
        <div className="flex items-baseline gap-1.5 flex-wrap">
          <span className={`text-xl font-extrabold font-mono-num tracking-tight leading-tight ${th.value}`}>{totalCount}</span>
          {subText && <span className={`text-[11px] font-semibold font-mono-num ${th.sub}`}>{subText}</span>}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1">
          {freqs.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFreqClick?.(f.key);
              }}
              className={`px-1 py-1 rounded-lg border text-center transition-colors ${th.freqBtn}`}
              title={`View ${f.key.toLowerCase()} loans`}
            >
              <div className="text-[10px] font-bold opacity-75 leading-tight">{f.short}</div>
              <div className="text-xs font-extrabold font-mono-num leading-tight">{byFreq?.[f.key] ?? 0}</div>
            </button>
          ))}
        </div>
      </div>

      <a
        href={href || '#'}
        onClick={(e) => {
          e.stopPropagation();
          if (href && isModifiedClick(e)) return;
          e.preventDefault();
          onCardClick?.();
        }}
        className={`flex items-center justify-between text-[11px] font-semibold pt-1.5 border-t ${th.divider} ${th.link}`}
      >
        <span className="truncate">{destinationLabel}</span>
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
      </a>
    </div>
  );
}

export default function DashboardPage({ activeBranchId, settings, onNavigate, syncTick = 0 }) {
  const { t } = useLanguage();
  const financeType = getFinanceType(settings);
  const isIndividualOnly = financeType === 'INDIVIDUAL';
  const enabledIndTypes = getEnabledIndividualCollectionTypes(settings);
  const enabledIndKeys = enabledIndTypes.map((i) => i.key);
  const monthlyFlatEnabled = isIndividualCollectionTypeEnabled('MONTHLY_REDUCING', settings);
  const [mode, setMode] = useState(() => (isIndividualOnly ? 'INDIVIDUAL' : 'GROUP')); // GROUP | INDIVIDUAL
  const [indTypeFilter, setIndTypeFilter] = useState('ALL');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (financeType === 'GROUP' && mode !== 'GROUP') setMode('GROUP');
    else if (financeType === 'INDIVIDUAL' && mode !== 'INDIVIDUAL') setMode('INDIVIDUAL');
  }, [financeType, mode]);

  useEffect(() => {
    if (indTypeFilter !== 'ALL' && !enabledIndKeys.includes(indTypeFilter)) {
      setIndTypeFilter('ALL');
    }
  }, [indTypeFilter, enabledIndKeys.join(',')]);

  const loadDashboard = (branchId) => {
    const query = branchId ? `?branchId=${branchId}` : '';
    setLoading(true);
    setError('');
    return apiFetch(`/dashboard${query}`)
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        setError(err.message || 'Unable to load dashboard data.');
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    let active = true;
    const query = activeBranchId ? `?branchId=${activeBranchId}` : '';
    setLoading(true);
    setError('');
    apiFetch(`/dashboard${query}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Unable to load dashboard data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const onChanged = () => {
      apiFetch(`/dashboard${query}`)
        .then((res) => { if (active) setData(res); })
        .catch(() => {});
    };
    window.addEventListener('micro360:data-changed', onChanged);
    return () => {
      active = false;
      window.removeEventListener('micro360:data-changed', onChanged);
    };
  }, [activeBranchId, syncTick]);

  if (error && !data) {
    return (
      <div className="space-y-3">
        <AlertBanner type="error" message={error} onClose={() => setError('')} />
        <button
          type="button"
          onClick={() => loadDashboard(activeBranchId)}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs"
        >
          Retry Loading Dashboard
        </button>
      </div>
    );
  }
  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="h-12 bg-white/80 rounded-2xl animate-pulse w-full max-w-md" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }
  if (!data) return null;

  const today = new Date().toISOString().slice(0, 10);
  const {
    kpis = {},
    balances = { cashBalance: 0, bankBalance: 0 },
    group = {},
    individual = {},
    insights = {},
    riskAlerts = [],
    branchPerformance = [],
    agentSummary = []
  } = data;

  const grpOutstandingTotal = Number(group.outstandingPrincipal || 0) + Number(group.outstandingInterest || 0);
  const indOutstandingTotal = Number(individual.outstandingPrincipal || 0) + Number(individual.outstandingInterest || 0);
  const parPctValue = Number(kpis?.parPct ?? 0);
  const indMainStats = resolveIndividualDashboardStats(data, indTypeFilter, enabledIndKeys);
  const typeLabelMap = {
    ALL: 'All Types',
    DAILY: 'Daily',
    WEEKLY: 'Weekly',
    BIWEEKLY: 'Bi-Weekly',
    MONTHLY: 'Monthly EMI',
    MONTHLY_REDUCING: 'Monthly Interest'
  };
  const selectedTypeLabel = typeLabelMap[indTypeFilter] || indTypeFilter;
  const activeNavFreq = indTypeFilter !== 'ALL' ? indTypeFilter : '';

  return (
    <div className="space-y-6">
      {error && <AlertBanner type="error" message={error} onClose={() => setError('')} />}
      {/* Top Executive Switcher & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {isIndividualOnly ? (
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/25">
              <LayoutDashboard className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 leading-tight">Main Dashboard</h1>
              <p className="text-xs text-slate-500">
                Individual Loan Portfolio · Filter: <strong className="text-indigo-700">{selectedTypeLabel}</strong>
              </p>
            </div>
          </div>
        ) : (
          <div className="inline-flex p-1 bg-white border border-slate-200/90 rounded-2xl shadow-xs">
            {financeType !== 'INDIVIDUAL' && (
              <button
                type="button"
                onClick={() => setMode('GROUP')}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition-all ${
                  mode === 'GROUP'
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-4 h-4" />
                {t('dash.groupSection', 'Group Loan Dashboard')}
              </button>
            )}
            {financeType !== 'GROUP' && (
              <button
                type="button"
                onClick={() => setMode('INDIVIDUAL')}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition-all ${
                  mode === 'INDIVIDUAL'
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-4 h-4" />
                {t('dash.indSection', 'Individual Loan Dashboard')}
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              onNavigate('entry', mode === 'GROUP' ? 'group_loan' : 'individual_loan', {
                category: mode,
                frequency: mode === 'INDIVIDUAL' ? activeNavFreq : undefined,
                openCreate: true
              })
            }
            className="px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 shadow-xs transition-colors"
          >
            + {mode === 'GROUP' ? t('menu.entry.group_loan', 'Group Loan') : t('menu.entry.individual_loan', 'Individual Loan')}
          </button>
          <button
            type="button"
            onClick={() =>
              onNavigate('billing', 'emi_collection', {
                billingMode: mode,
                frequency: mode === 'INDIVIDUAL' ? activeNavFreq : undefined,
                openCollectModal: true
              })
            }
            className="px-4 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/25 transition-all"
          >
            {t('common.collectEmi', 'Collect EMI')}
          </button>
        </div>
      </div>

      {/* Collection Type Switcher for Main Dashboard (Individual Loan Mode) */}
      {isIndividualOnly && (
        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200/90 rounded-2xl p-2 shadow-xs">
          <button
            type="button"
            onClick={() => setIndTypeFilter('ALL')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition-all ${
              indTypeFilter === 'ALL'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-transparent shadow-xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            All
          </button>
          {enabledIndTypes.map((ct) => {
            const label = ct.key === 'MONTHLY_REDUCING' ? 'Monthly Interest' : ct.label;
            const active = indTypeFilter === ct.key;
            return (
              <button
                key={ct.key}
                type="button"
                onClick={() => setIndTypeFilter(ct.key)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl border transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-transparent shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {/* Mode-Specific Refined Light Fintech Navigation KPI Grid */}
      {!isIndividualOnly && mode === 'GROUP' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          <StatCard
            title={t('dash.activeGroupLoans', 'Active Group Loans')}
            value={group.activeLoans ?? 0}
            sub={`Principal: ${formatINR(group.activePrincipal || 0)}`}
            icon={Landmark}
            theme="indigo"
            destinationLabel="Loan Entry · Active Group"
            href={buildErpHref('entry', 'group_loan', { category: 'GROUP', status: 'ACTIVE' })}
            onClick={() => onNavigate('entry', 'group_loan', { category: 'GROUP', status: 'ACTIVE' })}
          />
          <StatCard
            title={t('dash.closedGroupLoans', 'Closed Group Loans')}
            value={group.closedLoans ?? 0}
            sub="Settled & completed group loans"
            icon={CheckCircle2}
            theme="slate"
            destinationLabel="Loan Entry · Closed Group"
            href={buildErpHref('entry', 'group_loan', { category: 'GROUP', status: 'CLOSED' })}
            onClick={() => onNavigate('entry', 'group_loan', { category: 'GROUP', status: 'CLOSED' })}
          />
          <StatCard
            title={t('dash.totalMembers', 'Total Members')}
            value={group.totalMembers ?? 0}
            sub="Active JLG / SHG borrowers"
            icon={Users}
            theme="blue"
            destinationLabel="Customer Directory · Group"
            href={buildErpHref('customer', '', { loanType: 'GROUP' })}
            onClick={() => onNavigate('customer', '', { loanType: 'GROUP' })}
          />
          <StatCard
            title={t('dash.totalGroups', 'Total Groups')}
            value={group.totalGroups ?? 0}
            sub="All registered lending groups"
            icon={Layers}
            theme="violet"
            destinationLabel="Master · Group Master"
            href={buildErpHref('master', 'groups', { status: '' })}
            onClick={() => onNavigate('master', 'groups', { status: '' })}
          />
          <StatCard
            title="Active Groups"
            value={group.activeGroups ?? 0}
            sub="Currently operational groups"
            icon={UserCheck}
            theme="teal"
            destinationLabel="Master · Active Groups"
            href={buildErpHref('master', 'groups', { status: 'ACTIVE' })}
            onClick={() => onNavigate('master', 'groups', { status: 'ACTIVE' })}
          />
          <StatCard
            title={t('dash.cashBalance', 'Cash Balance')}
            value={formatINR(balances.cashBalance)}
            sub="Ledger 1001 · Cash-in-Hand"
            icon={Banknote}
            theme="emerald"
            destinationLabel="Accounts · Cash Book"
            href={buildErpHref('accounts', 'cash_book')}
            onClick={() => onNavigate('accounts', 'cash_book')}
          />
          <StatCard
            title={t('dash.bankBalance', 'Bank Balance')}
            value={formatINR(balances.bankBalance)}
            sub="Ledger 1002 · Bank / UPI"
            icon={Wallet}
            theme="sky"
            destinationLabel="Accounts · Bank Book"
            href={buildErpHref('accounts', 'bank_book')}
            onClick={() => onNavigate('accounts', 'bank_book')}
          />
          <StatCard
            title={t('dash.groupTodayCol', 'Today Collection (Group)')}
            value={formatINR(group.todayCollectionTotal || 0)}
            sub="Approved group sheet receipts today"
            icon={TrendingUp}
            theme="green"
            destinationLabel="Billing · Group EMI Sheet"
            href={buildErpHref('billing', 'emi_collection', { billingMode: 'GROUP' })}
            onClick={() => onNavigate('billing', 'emi_collection', { billingMode: 'GROUP', openCollectModal: true })}
          />
          <StatCard
            title="Today Collection (Cash / Bank)"
            value={formatINR(group.todayCollectionTotal || 0)}
            splitRows={[
              { label: 'Cash', value: formatINR(group.todayCashCollection || 0) },
              { label: 'Bank / UPI', value: formatINR(group.todayBankCollection || 0) }
            ]}
            icon={IndianRupee}
            theme="cyan"
            destinationLabel="Accounts · Day Book"
            href={buildErpHref('accounts', 'day_book', { dateFilter: today })}
            onClick={() => onNavigate('accounts', 'day_book', { dateFilter: today })}
          />
          <StatCard
            title="Outstanding (Principal / Interest)"
            value={formatINR(grpOutstandingTotal)}
            splitRows={[
              { label: 'Principal', value: formatINR(group.outstandingPrincipal || 0) },
              { label: 'Interest', value: formatINR(group.outstandingInterest || 0) }
            ]}
            icon={Landmark}
            theme="amber"
            destinationLabel="Reports · Group Portfolio"
            href={buildErpHref('reports', 'group_wise', { reportType: 'group_wise' })}
            onClick={() => onNavigate('reports', 'group_wise', { reportType: 'group_wise' })}
          />
        </div>
      ) : isIndividualOnly ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            <StatCard
              title={`Total Loan (${selectedTypeLabel})`}
              value={formatINR(indMainStats.totalLoanAmount)}
              sub={`${indMainStats.totalLoanCount} Loan Account${indMainStats.totalLoanCount === 1 ? '' : 's'}`}
              icon={Landmark}
              theme="indigo"
              destinationLabel="Loan Entry · Individual Loans"
              href={buildErpHref('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: activeNavFreq })}
              onClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: activeNavFreq })}
            />
            <StatCard
              title="Today Loans"
              value={formatINR(indMainStats.todayLoanAmount)}
              sub={`${indMainStats.todayLoanCount} New Today (${today})`}
              icon={CalendarClock}
              theme="blue"
              destinationLabel="Loan Entry · Today Loans"
              href={buildErpHref('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: activeNavFreq })}
              onClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: activeNavFreq })}
            />
            <StatCard
              title="Today Collections"
              value={formatINR(indMainStats.todayCollected)}
              sub={`Total Collected: ${formatINR(indMainStats.totalCollected)}`}
              icon={TrendingUp}
              theme="teal"
              destinationLabel="Billing · Individual EMI Sheet"
              href={buildErpHref('billing', 'emi_collection', { billingMode: 'INDIVIDUAL', frequency: activeNavFreq })}
              onClick={() => onNavigate('billing', 'emi_collection', { billingMode: 'INDIVIDUAL', frequency: activeNavFreq, openCollectModal: true })}
            />
            <StatCard
              title="Cash / Bank"
              value={`${formatINR(indMainStats.totalCash)} / ${formatINR(indMainStats.totalBank)}`}
              splitRows={[
                { label: `Today Cash (${formatINR(indMainStats.cashBalance)} bal)`, value: formatINR(indMainStats.todayCash) },
                { label: `Today Bank (${formatINR(indMainStats.bankBalance)} bal)`, value: formatINR(indMainStats.todayBank) }
              ]}
              icon={Wallet}
              theme="emerald"
              destinationLabel="Accounts · Cash & Bank Books"
              href={buildErpHref('accounts', 'cash_book')}
              onClick={() => onNavigate('accounts', 'cash_book')}
            />
            <StatCard
              title="Prin Collections"
              value={formatINR(indMainStats.totalPrincipalCollected)}
              sub={`Today Principal: ${formatINR(indMainStats.todayPrincipalCollected)}`}
              icon={Banknote}
              theme="sky"
              destinationLabel="Reports · Principal Outstanding"
              href={buildErpHref('reports', 'principal_outstanding', { reportType: 'principal_outstanding', frequency: activeNavFreq || 'ALL' })}
              onClick={() => onNavigate('reports', 'principal_outstanding', { reportType: 'principal_outstanding', frequency: activeNavFreq || 'ALL' })}
            />
            <StatCard
              title="Int Collections"
              value={formatINR(indMainStats.totalInterestCollected)}
              sub={`Today Interest: ${formatINR(indMainStats.todayInterestCollected)}`}
              icon={IndianRupee}
              theme="amber"
              destinationLabel="Reports · Interest Outstanding"
              href={buildErpHref('reports', 'interest_outstanding', { reportType: 'interest_outstanding', frequency: activeNavFreq || 'ALL' })}
              onClick={() => onNavigate('reports', 'interest_outstanding', { reportType: 'interest_outstanding', frequency: activeNavFreq || 'ALL' })}
            />
            <div className="sm:col-span-2 rounded-xl p-3.5 flex flex-col justify-between gap-2 bg-gradient-to-br from-violet-50/90 via-white to-violet-100/55 text-slate-900 border border-violet-200 border-t-4 border-t-violet-600 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-violet-950/80">Customers (By Collection Type)</span>
                  <div className="text-xl font-extrabold font-mono-num tracking-tight text-slate-950 mt-0.5 tabular-nums">
                    {indMainStats.customerCount} <span className="text-xs font-semibold text-violet-700">({selectedTypeLabel})</span>
                  </div>
                </div>
                <div className="w-7 h-7 rounded-lg bg-violet-100 text-violet-700 ring-1 ring-violet-300/70 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
                {indMainStats.customersByType.map((ct) => {
                  const lbl = ct.key === 'MONTHLY_REDUCING' ? 'Monthly Int.' : (typeLabelMap[ct.key] || ct.key);
                  const activePill = indTypeFilter === ct.key;
                  return (
                    <button
                      key={ct.key}
                      type="button"
                      onClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: ct.key })}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors ${
                        activePill
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-violet-100/80 hover:bg-violet-200/80 border-violet-200 text-violet-950'
                      }`}
                    >
                      <span className={`block text-[10px] font-medium truncate ${activePill ? 'text-violet-100' : 'text-violet-900/75'}`}>{lbl}</span>
                      <span className="block font-mono-num font-bold text-xs tabular-nums">{ct.count}</span>
                    </button>
                  );
                })}
              </div>
              <a
                href={buildErpHref('customer', '', { loanType: 'INDIVIDUAL' })}
                onClick={(e) => {
                  if (isModifiedClick(e)) return;
                  e.preventDefault();
                  onNavigate('customer', '', { loanType: 'INDIVIDUAL' });
                }}
                className="flex items-center justify-between text-[11px] font-semibold pt-1.5 border-t border-violet-100 text-violet-700 hover:underline"
              >
                <span>Open Customer Directory (Individual)</span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          <FrequencyBreakdownCard
            title={t('dash.activeIndLoans', 'Active Loans (D / W / BW / M)')}
            totalCount={individual.activeLoans ?? 0}
            subText={`· ${formatINR(individual.activePrincipal || 0)}`}
            byFreq={individual.activeByFreq}
            enabledFreqKeys={enabledIndKeys}
            icon={Landmark}
            theme="indigo"
            destinationLabel="Loan Entry · Active Individual"
            href={buildErpHref('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'ACTIVE' })}
            onCardClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'ACTIVE' })}
            onFreqClick={(freq) => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'ACTIVE', frequency: freq })}
          />
          <FrequencyBreakdownCard
            title={t('dash.closedIndLoans', 'Closed Loans (D / W / BW / M)')}
            totalCount={individual.closedLoans ?? 0}
            subText="Completed"
            byFreq={individual.closedByFreq}
            enabledFreqKeys={enabledIndKeys}
            icon={CheckCircle2}
            theme="slate"
            destinationLabel="Loan Entry · Closed Individual"
            href={buildErpHref('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'CLOSED' })}
            onCardClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'CLOSED' })}
            onFreqClick={(freq) => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', status: 'CLOSED', frequency: freq })}
          />
          <StatCard
            title={t('dash.totalCustomers', 'Total Customers')}
            value={individual.totalCustomers ?? 0}
            sub={`All Active Directory: ${individual.allActiveCustomers ?? 0}`}
            icon={Users}
            theme="blue"
            destinationLabel="Customer Directory · Individual"
            href={buildErpHref('customer', '', { loanType: 'INDIVIDUAL' })}
            onClick={() => onNavigate('customer', '', { loanType: 'INDIVIDUAL' })}
          />
          <StatCard
            title={t('dash.cashBalance', 'Cash Balance')}
            value={formatINR(balances.cashBalance)}
            sub="Ledger 1001 · Cash-in-Hand"
            icon={Banknote}
            theme="emerald"
            destinationLabel="Accounts · Cash Book"
            href={buildErpHref('accounts', 'cash_book')}
            onClick={() => onNavigate('accounts', 'cash_book')}
          />
          <StatCard
            title={t('dash.bankBalance', 'Bank Balance')}
            value={formatINR(balances.bankBalance)}
            sub="Ledger 1002 · Bank / UPI"
            icon={Wallet}
            theme="sky"
            destinationLabel="Accounts · Bank Book"
            href={buildErpHref('accounts', 'bank_book')}
            onClick={() => onNavigate('accounts', 'bank_book')}
          />
          <StatCard
            title={t('dash.indTodayCol', 'Today Collection (Cash / Bank)')}
            value={formatINR(individual.todayCollectionTotal || 0)}
            splitRows={[
              { label: 'Cash', value: formatINR(individual.todayCashCollection || 0) },
              { label: 'Bank / UPI', value: formatINR(individual.todayBankCollection || 0) }
            ]}
            icon={TrendingUp}
            theme="teal"
            destinationLabel="Billing · Individual EMI Sheet"
            href={buildErpHref('billing', 'emi_collection', { billingMode: 'INDIVIDUAL' })}
            onClick={() => onNavigate('billing', 'emi_collection', { billingMode: 'INDIVIDUAL', openCollectModal: true })}
          />
          <StatCard
            title="Outstanding (Principal / Interest)"
            value={formatINR(indOutstandingTotal)}
            splitRows={[
              { label: 'Principal', value: formatINR(individual.outstandingPrincipal || 0) },
              { label: 'Interest', value: formatINR(individual.outstandingInterest || 0) }
            ]}
            icon={IndianRupee}
            theme="amber"
            destinationLabel="Reports · Individual Portfolio"
            href={buildErpHref('reports', 'individual_loan', { reportType: 'individual_loan' })}
            onClick={() => onNavigate('reports', 'individual_loan', { reportType: 'individual_loan' })}
          />
          {monthlyFlatEnabled && (
            <StatCard
              title={t('dash.monthlyInterestLoans', 'Monthly Interest Loans (Flat)')}
              value={individual.monthlyInterest?.activeCount ?? 0}
              splitRows={[
                { label: 'Rem. Principal', value: formatINR(individual.monthlyInterest?.remainingPrincipal || 0) },
                { label: 'Monthly Int. Due', value: formatINR(individual.monthlyInterest?.monthlyInterestDue || 0) }
              ]}
              icon={CalendarClock}
              theme="violet"
              destinationLabel="Loan Entry · Monthly Interest (Flat)"
              href={buildErpHref('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: 'MONTHLY_REDUCING' })}
              onClick={() => onNavigate('entry', 'individual_loan', { category: 'INDIVIDUAL', frequency: 'MONTHLY_REDUCING' })}
            />
          )}
        </div>
      )}

      {/* Live Portfolio Intelligence Strip (Directly Below KPI Cards) */}
      <div className="bg-gradient-to-r from-white via-indigo-50/60 to-sky-50/70 text-slate-900 border border-indigo-200/80 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0 ring-1 ring-indigo-200/80">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="text-sm text-slate-700 leading-snug">
            <span className="font-bold text-slate-900">Portfolio Intelligence: </span>
            Collection efficiency is{' '}
            <span className="font-mono-num font-bold text-emerald-700">{insights.collectionEfficiencyPct ?? 100}%</span>
            {' · '}PAR Ratio{' '}
            <span className={`font-mono-num font-bold ${parPctValue > 5 ? 'text-rose-700' : 'text-sky-700'}`}>
              {parPctValue}%
            </span>
            {' · '}
            <span className="font-mono-num font-bold text-slate-900">{insights.dueTodayCount ?? 0}</span> installments due today
            {insights.overdueLoansCount > 0 && (
              <>
                {' · '}
                <span className="font-bold text-amber-700">
                  {insights.overdueLoansCount} overdue account(s)
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('pending_list', '', { scope: 'today' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white hover:bg-sky-50 text-slate-800 border border-slate-200 rounded-xl shadow-2xs transition-colors"
          >
            <CalendarClock className="w-4 h-4 text-sky-600" />
            Today Dues ({insights.dueTodayCount ?? 0})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports', 'par', { reportType: 'par' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl transition-colors"
          >
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            PAR Risk Report
          </button>
        </div>
      </div>

      {/* Risk Alerts + Agent Collection Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Collection Risk Alerts (Overdue Accounts)</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pending_list', '', { scope: 'overdue' })}
              className="text-sm font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
            >
              View Pending List <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50/90 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Loan / Customer</th>
                  <th className="py-3 px-4">Branch / Group</th>
                  <th className="py-3 px-4">DPD</th>
                  <th className="py-3 px-4 text-right">Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {riskAlerts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      Zero overdue accounts. Portfolio is 100% current.
                    </td>
                  </tr>
                ) : (
                  riskAlerts.map((a) => (
                    <tr
                      key={a.loan_id}
                      onClick={() => onNavigate('pending_list', '', { searchQuery: a.loan_no })}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{a.customer_name}</div>
                        <div className="text-xs font-mono-num text-blue-700">{a.loan_no} · {a.mobile}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        <div>{a.branch_name}</div>
                        <div className="text-xs text-slate-400">{a.group_name}</div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={`${a.max_dpd}d OVERDUE`} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold text-rose-700">
                        {formatINR(a.overdue_amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Agent Summary */}
        <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Agent Collection Summary</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports', 'staff_wise', { reportType: 'staff_wise' })}
              className="text-sm font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
            >
              Report <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {agentSummary.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">No active staff records.</div>
            ) : (
              agentSummary.map((ag) => (
                <div key={ag.id} className="px-5 py-3.5 flex items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{ag.full_name}</div>
                    <div className="text-xs text-slate-400 truncate">{ag.role_name} · {ag.employee_code}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num font-bold text-emerald-700">{formatINR(ag.today_collected)}</div>
                    <div className="text-xs text-slate-400 font-mono-num">Total: {formatINR(ag.total_collected)}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Live Branch Summary */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Live Branch Performance</h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports', 'branch_wise', { reportType: 'branch_wise' })}
            className="text-sm font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
          >
            Branch Report <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/90 border-b border-slate-200 text-xs text-slate-500 uppercase">
              <tr>
                <th className="py-3 px-4">Branch</th>
                <th className="py-3 px-4 text-right">Active Loans</th>
                <th className="py-3 px-4 text-right">Total Disbursed</th>
                <th className="py-3 px-4 text-right">Total Collected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {branchPerformance.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-sm text-slate-400">
                    No branch portfolio records available yet.
                  </td>
                </tr>
              ) : (
                branchPerformance.map((b) => (
                  <tr key={b.id} className="hover:bg-blue-50/30">
                    <td className="py-3 px-4 font-semibold text-slate-900">{b.branch_name}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold">{b.active_loans ?? 0}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold">{formatINR(b.disbursed || 0)}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-emerald-700">{formatINR(b.collected || 0)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
