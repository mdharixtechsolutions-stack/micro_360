import React from 'react';
import {
  LayoutDashboard, Database, Users, FilePlus2, Receipt, Clock,
  BarChart3, BookOpen, ShieldCheck, Settings, ChevronDown, ChevronRight,
  LogOut, X, Sparkles, PanelLeftClose, PanelLeftOpen, Smartphone
} from 'lucide-react';
import { useLanguage } from '../utils/i18n.js';
import { getFinanceType, normalizeCompanyProfile } from '../domain/settingsConfig.js';
import { buildErpHref, isModifiedClick } from '../utils/urlNav.js';

export const MENU_TREE = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, children: [] },
  {
    key: 'master',
    label: 'Master',
    icon: Database,
    children: [
      { key: 'locations', label: 'Location / Center Master' },
      { key: 'groups', label: 'Group Master' },
      { key: 'schemes', label: 'Scheme Master' },
      { key: 'holidays', label: 'Holiday Calendar' }
    ]
  },
  { key: 'customer', label: 'Customer', icon: Users, children: [] },
  {
    key: 'entry',
    label: 'Loan Entry',
    icon: FilePlus2,
    children: [
      { key: 'group_loan', label: 'Group Loan' },
      { key: 'individual_loan', label: 'Individual Loan' },
      { key: 'survey_entry', label: 'Survey Entry' }
    ]
  },
  {
    key: 'billing',
    label: 'Billing',
    icon: Receipt,
    children: [
      { key: 'emi_collection', label: 'EMI Collection' },
      { key: 'preclosure', label: 'Pre-Closure / Foreclosure' }
    ]
  },
  { key: 'pending_list', label: 'Pending List', icon: Clock, children: [] },
  {
    key: 'reports',
    label: 'Reports',
    icon: BarChart3,
    children: [
      { key: 'demand_vs_collection', label: 'Demand Report' },
      { key: 'par', label: 'Portfolio at Risk (PAR)' },
      { key: 'ledger_statements', label: 'Ledger Statements' },
      { key: 'loan', label: 'Loan Portfolio Report' },
      { key: 'group_wise', label: 'Group-wise Loan Portfolio' },
      { key: 'individual_loan', label: 'Individual Loan Report' },
      { key: 'collection', label: 'Collection Register' },
      { key: 'bill_reports', label: 'Bill Reports' },
      { key: 'principal_outstanding', label: 'Principal Outstanding' },
      { key: 'interest_outstanding', label: 'Interest Outstanding' },
      { key: 'total_amount_reports', label: 'Total Amount Reports' },
      { key: 'doc_reports', label: 'Doc Reports' },
      { key: 'branch_wise', label: 'Branch-wise Summary' },
      { key: 'staff_wise', label: 'Staff-wise Collection' }
    ]
  },
  {
    key: 'accounts',
    label: 'Accounts',
    icon: BookOpen,
    children: [
      { key: 'ledger_create', label: 'Ledger Create' },
      { key: 'voucher', label: 'Voucher' },
      { key: 'day_book', label: 'Day Book' },
      { key: 'cash_book', label: 'Cash Book' },
      { key: 'bank_book', label: 'Bank Book' },
      { key: 'trial_balance', label: 'Trial Balance' },
      { key: 'profit_loss', label: 'Profit and Loss' },
      { key: 'balance_sheet', label: 'Balance Sheet' },
      { key: 'savings_refund', label: 'Saving Refund' }
    ]
  },
  {
    key: 'staff_role',
    label: 'Staff & Role',
    icon: ShieldCheck,
    children: [
      { key: 'management', label: 'Staff & Role Management' },
      { key: 'attendance', label: 'Attendance' },
      { key: 'salary_slip', label: 'Salary Slip' }
    ]
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: Settings,
    children: [
      { key: 'company_branch', label: 'Company & Branch' },
      { key: 'prefix_settings', label: 'Prefix Settings' },
      { key: 'receipt_design', label: 'Receipt Design' },
      { key: 'demand_sheet_design', label: 'Demand Sheet Design' },
      { key: 'multi_language', label: 'Multi-Language' },
      { key: 'loan_application_design', label: 'Loan Application Design' },
      { key: 'api_integrations', label: 'API Integrations' }
    ]
  }
];

export default function Sidebar({
  user,
  settings,
  visibleMenus,
  screenPermissions = {},
  activeModule,
  activeSubTab,
  expandedMenus,
  onToggleDropdown,
  onNavigate,
  onLogout,
  mobileOpen,
  onCloseMobile,
  collapsed = false,
  onToggleCollapse,
  onOpenMobileHub
}) {
  const { t } = useLanguage();
  const hasScreenMap = user?.role_code !== 'SUPER_ADMIN' && screenPermissions && Object.keys(screenPermissions).length > 0;
  const companyProfile = normalizeCompanyProfile(settings);
  const financeType = getFinanceType(settings);
  const [logoImgErr, setLogoImgErr] = React.useState(false);
  React.useEffect(() => {
    setLogoImgErr(false);
  }, [companyProfile.logoData]);

  return (
    <>
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden no-print"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 h-full bg-white text-slate-700 flex flex-col border-r border-slate-200/80 shadow-xs transition-all duration-200 lg:static lg:translate-x-0 shrink-0 no-print ${
          collapsed ? 'lg:w-[76px] w-72' : 'w-72'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-100 shrink-0">
          <div className={`flex items-center gap-3 min-w-0 ${collapsed ? 'lg:justify-center lg:w-full' : ''}`}>
            {companyProfile.logoData && !logoImgErr ? (
              <img
                src={companyProfile.logoData}
                alt={companyProfile.companyName || 'Company Logo'}
                onError={() => setLogoImgErr(true)}
                className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shadow-xs shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-sm shadow-blue-600/25 shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
            )}
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-base font-bold tracking-tight text-slate-900 leading-none truncate">
                  {companyProfile.logoData ? companyProfile.companyName : t('appName', 'Micro360')}
                </div>
                <div className="text-[11px] font-semibold text-blue-600 tracking-wider mt-1 truncate">{t('appTagline', 'MICROFINANCE ERP')}</div>
              </div>
            )}
          </div>
          {!collapsed && onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {collapsed && onToggleCollapse && (
          <div className="hidden lg:flex justify-center py-2 border-b border-slate-100">
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Expand sidebar"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 px-3 py-4 space-y-1.5 overflow-y-auto">
          {visibleMenus.map((menu) => {
            const Icon = menu.icon;
            const isActive = activeModule === menu.key;
            const menuLabel = (menu.key === 'dashboard' && financeType === 'INDIVIDUAL')
              ? 'Main Dashboard'
              : t(`menu.${menu.key}`, menu.label);
            const visibleChildren = menu.children.filter((sub) => {
              if (financeType === 'GROUP' && ['entry.individual_loan', 'reports.individual_loan'].includes(`${menu.key}.${sub.key}`)) {
                return false;
              }
              if (financeType === 'INDIVIDUAL' && [
                'master.groups', 'entry.group_loan', 'entry.survey_entry', 'reports.demand_vs_collection', 'reports.group_wise'
              ].includes(`${menu.key}.${sub.key}`)) {
                return false;
              }
              if (!hasScreenMap) return true;
              const entry = screenPermissions[`${menu.key}.${sub.key}`];
              return !entry || (entry.access && entry.view);
            });
            const hasChildren = visibleChildren.length > 0;
            const isExpanded = Boolean(expandedMenus[menu.key]);

            return (
              <div key={menu.key} className="space-y-1">
                {hasChildren ? (
                  <button
                    type="button"
                    title={collapsed ? menuLabel : undefined}
                    onClick={() => {
                      if (collapsed && onToggleCollapse) {
                        onToggleCollapse();
                      }
                      onToggleDropdown(menu.key);
                    }}
                    aria-expanded={isExpanded}
                    className={`w-full flex items-center ${
                      collapsed ? 'lg:justify-center lg:px-2' : 'justify-between px-3.5'
                    } py-3 text-[15px] font-semibold rounded-xl transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-600/25'
                        : 'text-slate-700 hover:bg-[#f4f7fe] hover:text-blue-700'
                    }`}
                  >
                    <span className={`flex items-center gap-3 min-w-0 ${collapsed ? 'lg:justify-center' : ''}`}>
                      <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                      <span className={`truncate ${collapsed ? 'lg:hidden' : ''}`}>{menuLabel}</span>
                    </span>
                    {!collapsed && (
                      isExpanded
                        ? <ChevronDown className="w-4 h-4 shrink-0 opacity-85" />
                        : <ChevronRight className="w-4 h-4 shrink-0 opacity-65" />
                    )}
                  </button>
                ) : (
                  <a
                    href={buildErpHref(menu.key, '')}
                    title={collapsed ? menuLabel : undefined}
                    onClick={(e) => {
                      if (isModifiedClick(e)) return;
                      e.preventDefault();
                      onNavigate(menu.key, '');
                    }}
                    className={`w-full flex items-center ${
                      collapsed ? 'lg:justify-center lg:px-2' : 'justify-between px-3.5'
                    } py-3 text-[15px] font-semibold rounded-xl transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-600/25'
                        : 'text-slate-700 hover:bg-[#f4f7fe] hover:text-blue-700'
                    }`}
                  >
                    <span className={`flex items-center gap-3 min-w-0 ${collapsed ? 'lg:justify-center' : ''}`}>
                      <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                      <span className={`truncate ${collapsed ? 'lg:hidden' : ''}`}>{menuLabel}</span>
                    </span>
                  </a>
                )}

                {hasChildren && isExpanded && !collapsed && (
                  <div className="mt-1 ml-4 pl-3 border-l-2 border-blue-100 space-y-1 py-1">
                    {visibleChildren.map((sub) => {
                      const subActive = isActive && activeSubTab === sub.key;
                      const subLabel = t(`menu.${menu.key}.${sub.key}`, sub.label);
                      return (
                        <a
                          key={sub.key}
                          href={buildErpHref(menu.key, sub.key)}
                          onClick={(e) => {
                            if (isModifiedClick(e)) return;
                            e.preventDefault();
                            onNavigate(menu.key, sub.key, null, { fromSubmenu: true });
                          }}
                          className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors truncate flex items-center gap-2.5 ${
                            subActive
                              ? 'text-blue-700 bg-blue-50 font-semibold'
                              : 'text-slate-600 font-medium hover:text-blue-700 hover:bg-[#f4f7fe]'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${subActive ? 'bg-blue-600' : 'bg-slate-300'}`} />
                          <span className="truncate">{subLabel}</span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {onOpenMobileHub && (
          <div className="px-3 pb-2.5 pt-2 border-t border-slate-100 shrink-0">
            <button
              type="button"
              onClick={onOpenMobileHub}
              title="Download Admin App"
              className={`w-full flex items-center ${
                collapsed ? 'lg:justify-center lg:px-2 py-2.5' : 'justify-between px-3.5 py-2.5'
              } rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white shadow-sm shadow-blue-600/20 transition-all`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </span>
                {!collapsed && (
                  <span className="text-left min-w-0">
                    <span className="block text-xs font-bold leading-tight truncate">Download Admin App</span>
                    <span className="block text-[10px] text-blue-100 leading-tight truncate">APK, QR &amp; Selfie Attendance</span>
                  </span>
                )}
              </span>
            </button>
          </div>
        )}

        <div className={`p-3.5 border-t border-slate-100 flex items-center ${collapsed ? 'lg:justify-center' : 'justify-between'} gap-2.5 text-sm bg-slate-50/70 shrink-0`}>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-semibold text-slate-900 truncate">{user.full_name}</div>
              <div className="text-xs text-slate-500 truncate">{user.role_name}</div>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            title={t('common.signOut', 'Sign Out')}
            className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 shrink-0 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>
    </>
  );
}
