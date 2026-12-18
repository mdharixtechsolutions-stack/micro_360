// Canonical Micro360 Screen & Sub-Menu Catalog used by Sidebar and Staff & Role Permission Matrix
export const SCREEN_CATALOG = [
  { screenKey: 'dashboard', moduleKey: 'dashboard', label: 'Dashboard', group: 'Core' },

  { screenKey: 'master.locations', moduleKey: 'master', subKey: 'locations', label: 'Master → Location / Center Master', group: 'Master' },
  { screenKey: 'master.groups', moduleKey: 'master', subKey: 'groups', label: 'Master → Group Master', group: 'Master' },
  { screenKey: 'master.schemes', moduleKey: 'master', subKey: 'schemes', label: 'Master → Scheme Master', group: 'Master' },

  { screenKey: 'customer', moduleKey: 'customer', label: 'Customer', group: 'Operations' },
  { screenKey: 'entry.group_loan', moduleKey: 'entry', subKey: 'group_loan', label: 'Loan Entry → Group Loan', group: 'Loan Entry' },
  { screenKey: 'entry.individual_loan', moduleKey: 'entry', subKey: 'individual_loan', label: 'Loan Entry → Individual Loan', group: 'Loan Entry' },
  { screenKey: 'entry.survey_entry', moduleKey: 'entry', subKey: 'survey_entry', label: 'Loan Entry → Survey Entry', group: 'Loan Entry' },

  { screenKey: 'billing.emi_collection', moduleKey: 'billing', subKey: 'emi_collection', label: 'Billing → EMI Collection', group: 'Billing' },
  { screenKey: 'billing.preclosure', moduleKey: 'billing', subKey: 'preclosure', label: 'Billing → Pre-Closure / Foreclosure', group: 'Billing' },

  { screenKey: 'pending_list', moduleKey: 'pending_list', label: 'Pending List', group: 'Operations' },

  { screenKey: 'reports.demand_vs_collection', moduleKey: 'reports', subKey: 'demand_vs_collection', label: 'Reports → Demand Report', group: 'Reports' },
  { screenKey: 'reports.par', moduleKey: 'reports', subKey: 'par', label: 'Reports → Portfolio at Risk (PAR)', group: 'Reports' },
  { screenKey: 'reports.ledger_statements', moduleKey: 'reports', subKey: 'ledger_statements', label: 'Reports → Ledger Statements', group: 'Reports' },
  { screenKey: 'reports.loan', moduleKey: 'reports', subKey: 'loan', label: 'Reports → Loan Portfolio Report', group: 'Reports' },
  { screenKey: 'reports.group_wise', moduleKey: 'reports', subKey: 'group_wise', label: 'Reports → Group-wise Loan Portfolio', group: 'Reports' },
  { screenKey: 'reports.individual_loan', moduleKey: 'reports', subKey: 'individual_loan', label: 'Reports → Individual Loan Report', group: 'Reports' },
  { screenKey: 'reports.collection', moduleKey: 'reports', subKey: 'collection', label: 'Reports → Collection Register', group: 'Reports' },
  { screenKey: 'reports.bill_reports', moduleKey: 'reports', subKey: 'bill_reports', label: 'Reports → Bill Reports', group: 'Reports' },
  { screenKey: 'reports.principal_outstanding', moduleKey: 'reports', subKey: 'principal_outstanding', label: 'Reports → Principal Outstanding', group: 'Reports' },
  { screenKey: 'reports.interest_outstanding', moduleKey: 'reports', subKey: 'interest_outstanding', label: 'Reports → Interest Outstanding', group: 'Reports' },
  { screenKey: 'reports.total_amount_reports', moduleKey: 'reports', subKey: 'total_amount_reports', label: 'Reports → Total Amount Reports', group: 'Reports' },
  { screenKey: 'reports.doc_reports', moduleKey: 'reports', subKey: 'doc_reports', label: 'Reports → Doc Reports', group: 'Reports' },
  { screenKey: 'reports.branch_wise', moduleKey: 'reports', subKey: 'branch_wise', label: 'Reports → Branch-wise Summary', group: 'Reports' },
  { screenKey: 'reports.staff_wise', moduleKey: 'reports', subKey: 'staff_wise', label: 'Reports → Staff-wise Collection', group: 'Reports' },

  { screenKey: 'accounts.ledger_create', moduleKey: 'accounts', subKey: 'ledger_create', label: 'Accounts → Ledger Create', group: 'Accounts' },
  { screenKey: 'accounts.voucher', moduleKey: 'accounts', subKey: 'voucher', label: 'Accounts → Voucher', group: 'Accounts' },
  { screenKey: 'accounts.day_book', moduleKey: 'accounts', subKey: 'day_book', label: 'Accounts → Day Book', group: 'Accounts' },
  { screenKey: 'accounts.cash_book', moduleKey: 'accounts', subKey: 'cash_book', label: 'Accounts → Cash Book', group: 'Accounts' },
  { screenKey: 'accounts.bank_book', moduleKey: 'accounts', subKey: 'bank_book', label: 'Accounts → Bank Book', group: 'Accounts' },
  { screenKey: 'accounts.trial_balance', moduleKey: 'accounts', subKey: 'trial_balance', label: 'Accounts → Trial Balance', group: 'Accounts' },
  { screenKey: 'accounts.profit_loss', moduleKey: 'accounts', subKey: 'profit_loss', label: 'Accounts → Profit and Loss', group: 'Accounts' },
  { screenKey: 'accounts.balance_sheet', moduleKey: 'accounts', subKey: 'balance_sheet', label: 'Accounts → Balance Sheet', group: 'Accounts' },

  { screenKey: 'staff_role.management', moduleKey: 'staff_role', subKey: 'management', label: 'Staff & Role → Staff & Role Management', group: 'Administration' },
  { screenKey: 'staff_role.attendance', moduleKey: 'staff_role', subKey: 'attendance', label: 'Staff & Role → Attendance', group: 'Administration' },
  { screenKey: 'staff_role.salary_slip', moduleKey: 'staff_role', subKey: 'salary_slip', label: 'Staff & Role → Salary Slip', group: 'Administration' },

  { screenKey: 'settings.company_branch', moduleKey: 'settings', subKey: 'company_branch', label: 'Settings → Company & Branch', group: 'Administration' },
  { screenKey: 'settings.prefix_settings', moduleKey: 'settings', subKey: 'prefix_settings', label: 'Settings → Prefix Settings', group: 'Administration' },
  { screenKey: 'settings.receipt_design', moduleKey: 'settings', subKey: 'receipt_design', label: 'Settings → Receipt Design', group: 'Administration' },
  { screenKey: 'settings.multi_language', moduleKey: 'settings', subKey: 'multi_language', label: 'Settings → Multi-Language', group: 'Administration' },
  { screenKey: 'settings.loan_application_design', moduleKey: 'settings', subKey: 'loan_application_design', label: 'Settings → Loan Application Design', group: 'Administration' },
  { screenKey: 'settings.api_integrations', moduleKey: 'settings', subKey: 'api_integrations', label: 'Settings → API Integrations', group: 'Administration' }
];

export function buildPresetScreenPermissions(roleCode) {
  const code = String(roleCode || '').toUpperCase();
  return SCREEN_CATALOG.map((sc) => {
    if (code === 'SUPER_ADMIN') {
      return { screenKey: sc.screenKey, access: true, create: true, view: true, edit: true, delete: true };
    }
    if (code === 'MANAGER' || code === 'BRANCH_MANAGER' || code === 'ADMIN') {
      const isSettings = sc.moduleKey === 'settings';
      return {
        screenKey: sc.screenKey,
        access: true,
        create: !isSettings,
        view: true,
        edit: !isSettings,
        delete: false
      };
    }
    if (code === 'OFFICE_STAFF' || code === 'STAFF' || code === 'ACCOUNTANT') {
      const allowed = ['dashboard', 'customer', 'entry', 'billing', 'pending_list', 'reports', 'master'];
      const hasAccess = allowed.includes(sc.moduleKey);
      const canMutate = ['customer', 'entry', 'billing', 'pending_list'].includes(sc.moduleKey);
      return {
        screenKey: sc.screenKey,
        access: hasAccess,
        create: canMutate,
        view: hasAccess,
        edit: canMutate && sc.moduleKey !== 'billing',
        delete: false
      };
    }
    // COLLECTION_AGENT default
    const agentAllowed = ['dashboard', 'customer', 'entry', 'billing', 'pending_list'];
    const isAgentAllowed = agentAllowed.includes(sc.moduleKey) && sc.subKey !== 'preclosure';
    return {
      screenKey: sc.screenKey,
      access: isAgentAllowed,
      create: ['billing', 'customer', 'entry'].includes(sc.moduleKey),
      view: isAgentAllowed,
      edit: false,
      delete: false
    };
  });
}
