import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, getAuthToken, setAuthToken } from './utils/api.js';
import { emitErpDataChanged, parseErpLocation, syncErpUrl } from './utils/urlNav.js';
import { getFinanceType } from './domain/settingsConfig.js';
import { LanguageProvider, useLanguage } from './utils/i18n.js';
import ErrorBoundary from './components/ErrorBoundary.js';
import AuthGate from './components/AuthGate.jsx';
import Sidebar, { MENU_TREE } from './components/Sidebar.jsx';
import TopBar from './components/TopBar.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import LocationMaster from './pages/LocationMaster.jsx';
import GroupMaster from './pages/GroupMaster.jsx';
import SchemeMaster from './pages/SchemeMaster.jsx';
import HolidayCalendarPage from './pages/HolidayCalendarPage.jsx';
import CustomerList from './pages/CustomerList.jsx';
import LoanEntry from './pages/LoanEntry.jsx';
import SurveyEntryPage from './pages/SurveyEntryPage.jsx';
import Billing from './pages/Billing.jsx';
import PreClosure from './pages/PreClosure.jsx';
import PendingListPage from './pages/PendingListPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import AccountsPage from './pages/AccountsPage.jsx';
import SavingRefundPage from './pages/SavingRefundPage.jsx';
import StaffRolePage from './pages/StaffRolePage.jsx';
import AttendancePage from './pages/AttendancePage.jsx';
import SalarySlipPage from './pages/SalarySlipPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import ApprovalPage from './pages/ApprovalPage.jsx';
import MobileAppHubModal from './components/MobileAppHubModal.jsx';

function AppShell() {
  const { setLang } = useLanguage();
  const [user, setUser] = useState(null);
  const [restoringSession, setRestoringSession] = useState(() => Boolean(getAuthToken()));
  const [permissions, setPermissions] = useState({});
  const [screenPermissions, setScreenPermissions] = useState({});
  const [branches, setBranches] = useState([]);
  const [settings, setSettings] = useState({});
  const [activeBranchId, setActiveBranchId] = useState('');

  const initialUrlState = parseErpLocation();
  const [activeModule, setActiveModule] = useState(initialUrlState.module || 'dashboard');
  const [activeSubTab, setActiveSubTab] = useState(initialUrlState.sub || '');
  // Strict closed-by-default dropdowns except when deep-linked in a new tab
  const [expandedMenus, setExpandedMenus] = useState(() =>
    initialUrlState.module && initialUrlState.sub ? { [initialUrlState.module]: true } : {}
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileHubOpen, setMobileHubOpen] = useState(false);
  const [attendanceRefreshTick, setAttendanceRefreshTick] = useState(0);
  const [globalSyncTick, setGlobalSyncTick] = useState(0);

  // Contextual navigation filters passed from Dashboard cards or Global Search
  const [navContext, setNavContext] = useState(initialUrlState.context);
  // Customer -> Convert to Loan pre-fill payload
  const [loanPreFill, setLoanPreFill] = useState(null);

  // Top Header Bar Approval Counts
  const [approvalCounts, setApprovalCounts] = useState({
    groupLoans: 0,
    individualLoans: 0,
    collections: 0,
    waivers: 0,
    total: 0
  });

  // Global Header Search
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const refreshApprovalCounts = useCallback(async (branchOverride) => {
    if (!user) return;
    try {
      const bId = branchOverride !== undefined ? branchOverride : activeBranchId;
      const qs = bId ? `?branchId=${encodeURIComponent(bId)}` : '';
      const data = await apiFetch(`/approvals/summary${qs}`);
      if (data?.counts) {
        setApprovalCounts(data.counts);
      }
    } catch (_) {
      // Non-fatal badge poll error
    }
  }, [user, activeBranchId]);

  const notifyDataChanged = useCallback((detail = {}) => {
    setGlobalSyncTick((t) => t + 1);
    refreshApprovalCounts();
    emitErpDataChanged(detail);
  }, [refreshApprovalCounts]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseErpLocation();
      if (parsed.module) {
        const menu = MENU_TREE.find((m) => m.key === parsed.module);
        const resolvedSub = parsed.sub || menu?.children[0]?.key || '';
        setActiveModule(parsed.module);
        setActiveSubTab(resolvedSub);
        setNavContext(parsed.context || null);
        if (resolvedSub && menu?.children?.length) {
          setExpandedMenus((prev) => ({ ...prev, [parsed.module]: true }));
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  async function refreshAppShell() {
    try {
      const [me, brs, stgs] = await Promise.all([
        apiFetch('/auth/me'),
        apiFetch('/master/branches'),
        apiFetch('/settings')
      ]);
      setUser(me.user);
      setPermissions(me.permissions || {});
      setScreenPermissions(me.screenPermissions || {});
      setBranches(Array.isArray(brs) ? brs : []);
      setSettings(stgs);
      if (stgs?.language_settings?.defaultLanguage) {
        setLang(stgs.language_settings.defaultLanguage);
      }
      refreshApprovalCounts();
    } catch (_) {
      // Preserve current session state if background refresh fails transiently
    }
  }

  useEffect(() => {
    if (user) {
      Promise.all([apiFetch('/master/branches'), apiFetch('/settings')])
        .then(([brs, stgs]) => {
          setBranches(Array.isArray(brs) ? brs : []);
          setSettings(stgs);
          if (stgs?.language_settings?.defaultLanguage) {
            setLang(stgs.language_settings.defaultLanguage);
          }
        })
        .catch(() => {});
    }
  }, [user?.id]);

  useEffect(() => {
    if (user) {
      refreshApprovalCounts(activeBranchId);
    }
  }, [user?.id, activeBranchId, refreshApprovalCounts]);

  // Debounced Global Search
  useEffect(() => {
    const q = globalQuery.trim();
    if (!user || q.length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch(`/global-search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [globalQuery, user]);

  function handleAuthenticated(authUser, authPerms, authScreenPerms = {}, selectedBranch = '') {
    setUser(authUser);
    setPermissions(authPerms || {});
    setScreenPermissions(authScreenPerms || {});
    setExpandedMenus({});
    const scope = String(authUser?.data_scope || (authUser?.role_code === 'SUPER_ADMIN' ? 'ALL_BRANCHES' : 'BRANCH')).toUpperCase();
    if (scope !== 'ALL_BRANCHES' && authUser?.branch_id) {
      setActiveBranchId(String(authUser.branch_id));
    } else if (selectedBranch) {
      setActiveBranchId(String(selectedBranch));
    } else {
      setActiveBranchId('');
    }
    const parsedUrl = parseErpLocation();
    const urlAllowed = parsedUrl.module && (
      authUser.role_code === 'SUPER_ADMIN' ||
      parsedUrl.module === 'approvals' ||
      authPerms[parsedUrl.module]?.view
    );
    if (urlAllowed) {
      const menu = MENU_TREE.find((m) => m.key === parsedUrl.module);
      const resolvedSub = parsedUrl.sub || menu?.children[0]?.key || '';
      setActiveModule(parsedUrl.module);
      setActiveSubTab(resolvedSub);
      if (parsedUrl.context) setNavContext(parsedUrl.context);
      if (resolvedSub && menu?.children?.length) {
        setExpandedMenus({ [parsedUrl.module]: true });
      }
      syncErpUrl(parsedUrl.module, resolvedSub, parsedUrl.context, true);
    } else {
      const firstAllowed = MENU_TREE.find((m) => authUser.role_code === 'SUPER_ADMIN' || authPerms[m.key]?.view);
      if (firstAllowed) {
        const firstSub = firstAllowed.children[0]?.key || '';
        setActiveModule(firstAllowed.key);
        setActiveSubTab(firstSub);
        syncErpUrl(firstAllowed.key, firstSub, null, true);
      }
    }
  }

  useEffect(() => {
    if (!getAuthToken()) return;
    let active = true;
    apiFetch('/auth/me')
      .then((me) => {
        if (active) handleAuthenticated(me.user, me.permissions, me.screenPermissions);
      })
      .catch(() => {
        if (active) setAuthToken(null);
      })
      .finally(() => {
        if (active) setRestoringSession(false);
      });
    return () => { active = false; };
  }, []);

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setPermissions({});
    setScreenPermissions({});
    setExpandedMenus({});
    setNavContext(null);
    setActiveBranchId('');
    setApprovalCounts({ groupLoans: 0, individualLoans: 0, collections: 0, waivers: 0, total: 0 });
  }

  function navigateTo(moduleKey, subTabKey = '', context = null, opts = {}) {
    setActiveModule(moduleKey);
    const menu = MENU_TREE.find((m) => m.key === moduleKey);
    const resolvedSub = subTabKey || menu?.children[0]?.key || '';
    setActiveSubTab(resolvedSub);

    const nextCtx = context ? { ...context, module: moduleKey, subTab: resolvedSub, ts: Date.now() } : null;
    setNavContext(nextCtx);

    if (!opts.skipUrlPush) {
      syncErpUrl(moduleKey, resolvedSub, context);
    }

    if (!opts.fromSubmenu) {
      setExpandedMenus({});
    }

    setMobileMenuOpen(false);
    setSearchOpen(false);
    setGlobalQuery('');
  }

  function toggleDropdown(menuKey) {
    setExpandedMenus((prev) => ({ [menuKey]: !prev[menuKey] }));
  }

  function handleConvertToLoan(customer, category) {
    setLoanPreFill({ customer, category });
    navigateTo('entry', category === 'GROUP' ? 'group_loan' : 'individual_loan');
  }

  function handleLaunchAddonLoan({ customer, loan, recommendedLimit }) {
    const isMonthly = String(loan?.interest_basis || '').toUpperCase() === 'MONTHLY';
    const subKey = loan?.loan_category === 'GROUP' ? 'group_loan' : 'individual_loan';
    setLoanPreFill({
      customer,
      category: loan?.loan_category || 'INDIVIDUAL',
      parentLoan: loan,
      isMonthlyReducing: isMonthly,
      recommendedLimit: recommendedLimit || loan?.principal_amount || 10000
    });
    navigateTo('entry', subKey);
  }

  const financeType = getFinanceType(settings);

  useEffect(() => {
    if (!user) return;
    if (financeType === 'GROUP') {
      if (activeModule === 'entry' && activeSubTab === 'individual_loan') navigateTo('entry', 'group_loan', null, { skipUrlPush: true });
      else if (activeModule === 'reports' && activeSubTab === 'individual_loan') navigateTo('reports', 'demand_vs_collection', null, { skipUrlPush: true });
      else if (activeModule === 'approvals' && activeSubTab === 'individual_loan') navigateTo('approvals', 'group_loan', null, { skipUrlPush: true });
    } else if (financeType === 'INDIVIDUAL') {
      if (activeModule === 'master' && activeSubTab === 'groups') navigateTo('master', 'locations', null, { skipUrlPush: true });
      else if (activeModule === 'entry' && ['group_loan', 'survey_entry'].includes(activeSubTab)) navigateTo('entry', 'individual_loan', null, { skipUrlPush: true });
      else if (activeModule === 'reports' && ['demand_vs_collection', 'group_wise'].includes(activeSubTab)) navigateTo('reports', 'individual_loan', null, { skipUrlPush: true });
      else if (activeModule === 'approvals' && activeSubTab === 'group_loan') navigateTo('approvals', 'individual_loan', null, { skipUrlPush: true });
    }
  }, [financeType, activeModule, activeSubTab, user?.id]);

  if (restoringSession) {
    return <div className="min-h-screen flex items-center justify-center text-slate-600">Restoring your Micro360 session...</div>;
  }

  if (!user) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(user.role_code || '').toUpperCase());

  const getModPerm = (key, subKey = '') => {
    if (key === 'approvals') {
      return { create: isSupervisor, view: true, edit: isSupervisor, delete: false };
    }
    if (user.role_code === 'SUPER_ADMIN') {
      return { create: true, view: true, edit: true, delete: true };
    }
    if (subKey && screenPermissions && Object.keys(screenPermissions).length > 0) {
      const sp = screenPermissions[`${key}.${subKey}`];
      if (sp) {
        return {
          create: Boolean(sp.access && sp.create),
          view: Boolean(sp.access && sp.view),
          edit: Boolean(sp.access && sp.edit),
          delete: Boolean(sp.access && sp.delete)
        };
      }
    }
    if (screenPermissions && Object.keys(screenPermissions).length > 0 && screenPermissions[key]) {
      const sp = screenPermissions[key];
      return {
        create: Boolean(sp.access && sp.create),
        view: Boolean(sp.access && sp.view),
        edit: Boolean(sp.access && sp.edit),
        delete: Boolean(sp.access && sp.delete)
      };
    }
    return permissions[key] || { create: false, view: false, edit: false, delete: false };
  };

  const visibleMenus = MENU_TREE.filter((m) => getModPerm(m.key).view);
  const currentPerm = getModPerm(activeModule, activeSubTab);
  const activeMenuObj = MENU_TREE.find((m) => m.key === activeModule);
  const activeSubObj = activeMenuObj?.children.find((c) => c.key === activeSubTab)
    || (activeModule === 'approvals'
      ? {
          key: activeSubTab || 'group_loan',
          label: activeSubTab === 'individual_loan'
            ? 'Individual Loan Approval'
            : activeSubTab === 'collections'
            ? 'Collections Approval'
            : activeSubTab === 'waivers'
            ? 'Penalty Waiver Approval'
            : 'Group Loan Approval'
        }
      : null);

  const allowLangSwitch = settings?.language_settings?.allowUserSwitch !== false;

  function renderView() {
    if (!currentPerm.view) {
      return (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Access Restricted</h2>
          <p className="text-sm text-slate-500 mt-1">Your role or screen permission matrix does not grant view access to this screen.</p>
        </div>
      );
    }

    const ctx = navContext?.module === activeModule ? navContext : null;

    switch (activeModule) {
      case 'dashboard':
        return <DashboardPage activeBranchId={activeBranchId} settings={settings} onNavigate={navigateTo} syncTick={globalSyncTick} />;
      case 'approvals':
        return (
          <ApprovalPage
            subView={activeSubTab || (financeType === 'INDIVIDUAL' ? 'individual_loan' : 'group_loan')}
            user={user}
            settings={settings}
            activeBranchId={activeBranchId}
            onApprovalAction={() => notifyDataChanged({ type: 'APPROVAL_COMPLETED' })}
          />
        );
      case 'master':
        if (activeSubTab === 'groups' && financeType !== 'INDIVIDUAL') return <GroupMaster perms={currentPerm} navContext={ctx} />;
        if (activeSubTab === 'schemes') return <SchemeMaster perms={currentPerm} settings={settings} navContext={ctx} />;
        if (activeSubTab === 'holidays') return <HolidayCalendarPage perms={currentPerm} />;
        return <LocationMaster perms={currentPerm} navContext={ctx} />;
      case 'customer':
        return <CustomerList perms={currentPerm} navContext={ctx} onConvertToLoan={handleConvertToLoan} onNavigate={navigateTo} />;
      case 'entry':
        if (activeSubTab === 'survey_entry' && financeType !== 'INDIVIDUAL') {
          return (
            <SurveyEntryPage
              user={user}
              perms={currentPerm}
              activeBranchId={activeBranchId}
              onNavigate={navigateTo}
            />
          );
        }
        return (
          <LoanEntry
            subView={financeType === 'GROUP' ? 'group_loan' : financeType === 'INDIVIDUAL' ? 'individual_loan' : (activeSubTab || 'group_loan')}
            user={user}
            perms={currentPerm}
            settings={settings}
            syncTick={globalSyncTick}
            navContext={ctx}
            preFillRequest={loanPreFill}
            onClearPreFill={() => setLoanPreFill(null)}
            onLaunchAddonLoan={handleLaunchAddonLoan}
            onNavigate={navigateTo}
            onDataChanged={() => notifyDataChanged({ type: 'LOAN_CHANGED' })}
          />
        );
      case 'billing':
        if (activeSubTab === 'preclosure') return <PreClosure perms={currentPerm} settings={settings} navContext={ctx} onDataChanged={() => notifyDataChanged({ type: 'PRECLOSURE_SETTLED' })} />;
        return <Billing perms={currentPerm} settings={settings} navContext={ctx} onDataChanged={() => notifyDataChanged({ type: 'COLLECTION_RECORDED' })} />;
      case 'pending_list':
        return <PendingListPage navContext={ctx} settings={settings} onCollectShortcut={() => navigateTo('billing', 'emi_collection')} />;
      case 'reports':
        return <ReportsPage subView={activeSubTab || (financeType === 'INDIVIDUAL' ? 'individual_loan' : 'demand_vs_collection')} settings={settings} navContext={ctx} syncTick={globalSyncTick} />;
      case 'accounts':
        if (activeSubTab === 'savings_refund') return <SavingRefundPage perms={currentPerm} onDataChanged={(detail) => notifyDataChanged(detail || { type: 'SAVINGS_REFUNDED' })} />;
        return <AccountsPage subView={activeSubTab || 'ledger_create'} perms={currentPerm} settings={settings} navContext={ctx} user={user} activeBranchId={activeBranchId} syncTick={globalSyncTick} onDataChanged={(detail) => notifyDataChanged(detail || { type: 'ACCOUNTING_CHANGED' })} />;
      case 'staff_role':
        if (activeSubTab === 'attendance') {
          return <AttendancePage perms={currentPerm} activeBranchId={activeBranchId} refreshSignal={attendanceRefreshTick} />;
        }
        if (activeSubTab === 'salary_slip') {
          return <SalarySlipPage perms={currentPerm} settings={settings} activeBranchId={activeBranchId} />;
        }
        return <StaffRolePage perms={currentPerm} onPermissionsUpdated={refreshAppShell} />;
      case 'settings':
        return (
          <SettingsPage
            subView={activeSubTab || 'company_branch'}
            perms={currentPerm}
            onSettingsSaved={refreshAppShell}
            onDataCleared={() => {
              notifyDataChanged({ type: 'DEMO_DATA_CLEARED' });
              refreshAppShell();
            }}
          />
        );
      default:
        return null;
    }
  }

  return (
    <div className="erp-app-shell w-screen h-screen overflow-hidden flex bg-[#f4f7fe] text-slate-900">
      <Sidebar
        user={user}
        settings={settings}
        visibleMenus={visibleMenus}
        screenPermissions={screenPermissions}
        activeModule={activeModule}
        activeSubTab={activeSubTab}
        expandedMenus={expandedMenus}
        onToggleDropdown={toggleDropdown}
        onNavigate={navigateTo}
        onLogout={handleLogout}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onOpenMobileHub={() => setMobileHubOpen(true)}
      />

      <div className="erp-app-body flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <TopBar
          user={user}
          financeType={financeType}
          activeModule={activeModule}
          activeMenuObj={activeMenuObj}
          activeSubObj={activeSubObj}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          globalQuery={globalQuery}
          setGlobalQuery={setGlobalQuery}
          searchResults={searchResults}
          searchOpen={searchOpen}
          setSearchOpen={setSearchOpen}
          onNavigate={navigateTo}
          branches={branches}
          activeBranchId={activeBranchId}
          setActiveBranchId={setActiveBranchId}
          allowLangSwitch={allowLangSwitch}
          approvalCounts={approvalCounts}
          canCollectEmi={getModPerm('billing', 'emi_collection').create}
        />

        <main className="erp-app-main flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-6 py-5">
          <ErrorBoundary
            key={`${activeModule}-${activeSubTab}`}
            title="View Encountered an Error"
            resetLabel="Reset View to Dashboard"
            onReset={() => navigateTo('dashboard')}
          >
            {renderView()}
          </ErrorBoundary>
        </main>
      </div>

      <MobileAppHubModal
        open={mobileHubOpen}
        user={user}
        onClose={() => setMobileHubOpen(false)}
        onAttendanceSubmitted={() => setAttendanceRefreshTick((n) => n + 1)}
        onDataChanged={() => refreshApprovalCounts()}
      />
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState('EN');
  return (
    <ErrorBoundary title="Micro360 Application Error">
      <LanguageProvider lang={lang} setLang={setLang}>
        <AppShell />
      </LanguageProvider>
    </ErrorBoundary>
  );
}
