import React, { useEffect, useRef, useState } from 'react';
import {
  Menu, Search, X, Users, FileText, Receipt, Layers, ChevronRight,
  ChevronDown, Languages, CheckSquare, Check, UsersRound, UserCheck, Coins
} from 'lucide-react';
import { formatINR } from '../utils/finance.js';
import { SUPPORTED_LANGUAGES, useLanguage } from '../utils/i18n.js';
import { buildErpHref, isModifiedClick } from '../utils/urlNav.js';

export default function TopBar({
  user,
  financeType = 'BOTH',
  activeModule,
  activeMenuObj,
  activeSubObj,
  onOpenMobileMenu,
  globalQuery,
  setGlobalQuery,
  searchResults,
  searchOpen,
  setSearchOpen,
  onNavigate,
  branches = [],
  activeBranchId,
  setActiveBranchId,
  allowLangSwitch = true,
  approvalCounts = { groupLoans: 0, individualLoans: 0, collections: 0, total: 0 },
  canCollectEmi = false
}) {
  const { lang, setLang, t } = useLanguage();
  const searchBoxRef = useRef(null);
  const approvalRef = useRef(null);
  const langRef = useRef(null);

  const [approvalOpen, setApprovalOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);

  useEffect(() => {
    function handleOutside(e) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
      if (approvalRef.current && !approvalRef.current.contains(e.target)) {
        setApprovalOpen(false);
      }
      if (langRef.current && !langRef.current.contains(e.target)) {
        setLangOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [setSearchOpen]);

  const hasSearchHits =
    searchResults &&
    (searchResults.customers?.length > 0 ||
      searchResults.loans?.length > 0 ||
      searchResults.groups?.length > 0 ||
      searchResults.receipts?.length > 0);

  const activeTitle = activeModule === 'approvals'
    ? t('menu.approvals', 'Approval')
    : activeModule === 'loan_entry_form'
    ? t('menu.entry', 'Loan Entry')
    : (activeModule === 'dashboard' && financeType === 'INDIVIDUAL')
    ? 'Main Dashboard'
    : t(`menu.${activeModule}`, activeMenuObj?.label || 'Dashboard');

  const activeSubTitle = activeSubObj
    ? t(`menu.${activeModule}.${activeSubObj.key}`, activeSubObj.label)
    : '';

  const currentLangMeta = SUPPORTED_LANGUAGES.find((l) => l.code === lang) || SUPPORTED_LANGUAGES[0];
  const scopeCode = String(user?.data_scope || (user?.role_code === 'SUPER_ADMIN' ? 'ALL_BRANCHES' : 'BRANCH')).toUpperCase();
  const isAllBranches = scopeCode === 'ALL_BRANCHES';
  const scopeLabel = scopeCode === 'ALL_BRANCHES' ? 'All Branches' : scopeCode === 'OWN' ? 'Own Scope' : 'Branch Scope';
  const effectiveBranchValue = !isAllBranches && user?.branch_id ? String(user.branch_id) : activeBranchId;

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0 z-20 no-print">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
          aria-label="Open menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden sm:flex items-center gap-1.5 text-sm text-slate-500 min-w-0">
          <span className="font-bold text-slate-900 truncate">{activeTitle}</span>
          {activeSubTitle && (
            <>
              <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
              <span className="text-blue-700 font-semibold truncate">{activeSubTitle}</span>
            </>
          )}
        </div>
      </div>

      {/* Global Search */}
      <div ref={searchBoxRef} className="relative flex-1 max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={globalQuery}
          onChange={(e) => setGlobalQuery(e.target.value)}
          onFocus={() => globalQuery.trim().length >= 2 && setSearchOpen(true)}
          placeholder={`${t('common.search', 'Search')} customer, loan #, group, receipt...`}
          className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
        />
        {globalQuery && (
          <button
            type="button"
            onClick={() => {
              setGlobalQuery('');
              setSearchOpen(false);
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {searchOpen && searchResults && (
          <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl z-50 max-h-96 overflow-y-auto p-2 text-sm">
            {!hasSearchHits ? (
              <div className="py-5 text-center text-slate-400 text-xs">No matching records found for "{globalQuery}"</div>
            ) : (
              <div className="space-y-2.5">
                {searchResults.customers?.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" /> Customers
                    </div>
                    {searchResults.customers.map((c) => (
                      <button
                        key={`c-${c.id}`}
                        type="button"
                        onClick={() => onNavigate('customer', '', { searchQuery: c.customer_code })}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <span className="font-medium text-slate-900">{c.full_name}</span>
                        <span className="text-xs font-mono-num text-slate-500">{c.customer_code} · {c.mobile}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.loans?.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" /> Loans
                    </div>
                    {searchResults.loans.map((l) => (
                      <button
                        key={`l-${l.id}`}
                        type="button"
                        onClick={() =>
                          onNavigate('entry', l.loan_category === 'GROUP' ? 'group_loan' : 'individual_loan', {
                            category: l.loan_category,
                            searchQuery: l.loan_no
                          })
                        }
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <span className="font-medium text-slate-900">{l.loan_no} · {l.customer_name}</span>
                        <span className="text-xs font-mono-num text-blue-700">{formatINR(l.principal_amount)}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.groups?.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" /> Groups
                    </div>
                    {searchResults.groups.map((g) => (
                      <button
                        key={`g-${g.id}`}
                        type="button"
                        onClick={() => onNavigate('master', 'groups', { searchQuery: g.group_name })}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <span className="font-medium text-slate-900">{g.group_name}</span>
                        <span className="text-xs text-slate-500">{g.group_code} · {g.collection_type}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchResults.receipts?.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                      <Receipt className="w-3.5 h-3.5" /> Receipts
                    </div>
                    {searchResults.receipts.map((r) => (
                      <button
                        key={`r-${r.id}`}
                        type="button"
                        onClick={() => onNavigate('billing', 'emi_collection', { searchQuery: r.receipt_no })}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-blue-50 flex items-center justify-between"
                      >
                        <span className="font-medium text-slate-900">{r.receipt_no} · {r.customer_name}</span>
                        <span className="text-xs font-mono-num text-emerald-700">{formatINR(r.paid_amount)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Actions: Approval Dropdown, Language Switcher, Branch Selector, Collect EMI CTA */}
      <div className="flex items-center gap-2.5 shrink-0">
        {/* Approval Center Dropdown */}
        <div ref={approvalRef} className="relative">
          <button
            type="button"
            onClick={() => setApprovalOpen((o) => !o)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-semibold rounded-xl border transition-all ${
              activeModule === 'approvals'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : approvalCounts.total > 0
                ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <CheckSquare className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">{t('menu.approvals', 'Approval')}</span>
            <span
              className={`px-2 py-0.5 text-xs font-bold rounded-md font-mono-num ${
                activeModule === 'approvals'
                  ? 'bg-white/20 text-white'
                  : approvalCounts.total > 0
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {approvalCounts.total || 0}
            </span>
            <ChevronDown className="w-3.5 h-3.5 opacity-75" />
          </button>

          {approvalOpen && (
            <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50">
              <div className="px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                Approval Center
              </div>
              <a
                href={buildErpHref('approvals', 'group_loan')}
                onClick={(e) => {
                  if (isModifiedClick(e)) { setApprovalOpen(false); return; }
                  e.preventDefault();
                  setApprovalOpen(false);
                  onNavigate('approvals', 'group_loan');
                }}
                className="w-full px-3.5 py-2.5 text-sm text-left hover:bg-indigo-50 flex items-center justify-between transition-colors"
              >
                <span className="flex items-center gap-2.5 font-medium text-slate-800">
                  <UsersRound className="w-4 h-4 text-indigo-600" />
                  <span>{t('menu.approvals.group_loan', 'Group Loan Approval')}</span>
                </span>
                <span className="px-2 py-0.5 text-xs font-bold font-mono-num rounded-md bg-indigo-100 text-indigo-700">
                  {approvalCounts.groupLoans || 0}
                </span>
              </a>
              <a
                href={buildErpHref('approvals', 'individual_loan')}
                onClick={(e) => {
                  if (isModifiedClick(e)) { setApprovalOpen(false); return; }
                  e.preventDefault();
                  setApprovalOpen(false);
                  onNavigate('approvals', 'individual_loan');
                }}
                className="w-full px-3.5 py-2.5 text-sm text-left hover:bg-indigo-50 flex items-center justify-between transition-colors"
              >
                <span className="flex items-center gap-2.5 font-medium text-slate-800">
                  <UserCheck className="w-4 h-4 text-violet-600" />
                  <span>{t('menu.approvals.individual_loan', 'Individual Loan Approval')}</span>
                </span>
                <span className="px-2 py-0.5 text-xs font-bold font-mono-num rounded-md bg-violet-100 text-violet-700">
                  {approvalCounts.individualLoans || 0}
                </span>
              </a>
              <a
                href={buildErpHref('approvals', 'collections')}
                onClick={(e) => {
                  if (isModifiedClick(e)) { setApprovalOpen(false); return; }
                  e.preventDefault();
                  setApprovalOpen(false);
                  onNavigate('approvals', 'collections');
                }}
                className="w-full px-3.5 py-2.5 text-sm text-left hover:bg-indigo-50 flex items-center justify-between transition-colors"
              >
                <span className="flex items-center gap-2.5 font-medium text-slate-800">
                  <Coins className="w-4 h-4 text-emerald-600" />
                  <span>{t('menu.approvals.collections', 'Collections Approval')}</span>
                </span>
                <span className="px-2 py-0.5 text-xs font-bold font-mono-num rounded-md bg-emerald-100 text-emerald-700">
                  {approvalCounts.collections || 0}
                </span>
              </a>
            </div>
          )}
        </div>

        {/* 6-Language Switcher Dropdown */}
        {allowLangSwitch && (
          <div ref={langRef} className="relative">
            <button
              type="button"
              onClick={() => setLangOpen((o) => !o)}
              title="Switch Interface Language"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold border border-slate-200 rounded-xl bg-white hover:bg-slate-50 text-slate-700 transition-colors"
            >
              <Languages className="w-4 h-4 text-blue-600" />
              <span className="hidden sm:inline">{currentLangMeta.native}</span>
              <span className="sm:hidden">{currentLangMeta.short}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {langOpen && (
              <div className="absolute right-0 mt-1.5 w-56 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 z-50">
                <div className="px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                  {t('common.language', 'Select Language')}
                </div>
                {SUPPORTED_LANGUAGES.map((item) => {
                  const selected = lang === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        setLang(item.code);
                        setLangOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-sm text-left flex items-center justify-between hover:bg-blue-50 transition-colors ${
                        selected ? 'bg-blue-50/70 text-blue-700 font-semibold' : 'text-slate-700'
                      }`}
                    >
                      <span>{item.native} <span className="text-xs text-slate-400">({item.title})</span></span>
                      {selected && <Check className="w-4 h-4 text-blue-600" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <span
          title={`Effective Data Visibility Scope: ${scopeCode}`}
          className={`hidden xl:inline-flex items-center px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
            scopeCode === 'ALL_BRANCHES'
              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
              : scopeCode === 'OWN'
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-sky-50 text-sky-700 border-sky-200'
          }`}
        >
          {scopeLabel}
        </span>

        <select
          value={effectiveBranchValue}
          disabled={!isAllBranches}
          onChange={(e) => setActiveBranchId(e.target.value)}
          title={!isAllBranches ? `Branch locked by ${scopeLabel} policy` : 'Filter active branch'}
          className="hidden xl:block px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-100 disabled:text-slate-600 disabled:cursor-not-allowed"
        >
          {isAllBranches && <option value="">{t('common.allBranches', 'All Branches')}</option>}
          {branches.map((b) => (
            <option key={b.id} value={b.id}>{b.branch_name}</option>
          ))}
        </select>

        {canCollectEmi && (
          <button
            type="button"
            onClick={() => onNavigate('billing', 'emi_collection', { openCollectModal: true })}
            className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/20 transition-all"
          >
            + {t('common.collectEmi', 'Collect EMI')}
          </button>
        )}

        <div className="hidden md:flex items-center gap-2.5 pl-2.5 border-l border-slate-200">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-bold text-sm flex items-center justify-center">
            {user.full_name?.slice(0, 1).toUpperCase()}
          </div>
          <div className="text-right leading-tight">
            <div className="text-sm font-semibold text-slate-900">{user.full_name}</div>
            <div className="text-xs text-slate-500">{user.role_name}</div>
          </div>
        </div>
      </div>
    </header>
  );
}
