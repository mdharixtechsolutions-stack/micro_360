import db from './mysql.js';

export function runInTransaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch (_) {
      // ignore rollback errors
    }
    throw err;
  }
}

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function initDatabase() {
  const schema = `
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_code TEXT NOT NULL UNIQUE,
      role_name TEXT NOT NULL,
      description TEXT DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      module_key TEXT NOT NULL,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      UNIQUE(role_id, module_key)
    );

    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_code TEXT NOT NULL UNIQUE,
      branch_name TEXT NOT NULL,
      address TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      manager_name TEXT NOT NULL DEFAULT '',
      receipt_prefix TEXT NOT NULL DEFAULT 'M360',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_code TEXT NOT NULL UNIQUE,
      branch_id INTEGER REFERENCES branches(id),
      location_name TEXT NOT NULL,
      state TEXT NOT NULL,
      district TEXT NOT NULL,
      city TEXT NOT NULL,
      pincode TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT NOT NULL UNIQUE,
      username TEXT DEFAULT '',
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      email TEXT DEFAULT '',
      branch_id INTEGER REFERENCES branches(id),
      role_id INTEGER NOT NULL REFERENCES roles(id),
      password_hash TEXT NOT NULL,
      login_time_from TEXT NOT NULL DEFAULT '00:00',
      login_time_to TEXT NOT NULL DEFAULT '23:59',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      joined_date TEXT NOT NULL DEFAULT (date('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_screen_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      screen_key TEXT NOT NULL,
      has_access INTEGER NOT NULL DEFAULT 0,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      UNIQUE(staff_id, screen_key)
    );

    CREATE TABLE IF NOT EXISTS staff_dashboard_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      widget_key TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 1,
      UNIQUE(staff_id, widget_key)
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PRESENT',
      check_in_time TEXT DEFAULT '09:30',
      check_out_time TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      UNIQUE(staff_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS collection_holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      holiday_date TEXT NOT NULL UNIQUE,
      holiday_name TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS collection_calendar_settings (
      id INTEGER PRIMARY KEY,
      skip_sundays INTEGER NOT NULL DEFAULT 1,
      updated_by INTEGER REFERENCES staff(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_location_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      location_address TEXT DEFAULT '',
      action_tag TEXT NOT NULL DEFAULT 'Location Ping',
      reference_type TEXT DEFAULT '',
      reference_id INTEGER,
      logged_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS salary_slips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slip_no TEXT NOT NULL UNIQUE,
      staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      salary_month TEXT NOT NULL,
      working_days INTEGER NOT NULL DEFAULT 26,
      present_days REAL NOT NULL DEFAULT 0,
      half_days INTEGER NOT NULL DEFAULT 0,
      leave_days INTEGER NOT NULL DEFAULT 0,
      absent_days INTEGER NOT NULL DEFAULT 0,
      basic_pay REAL NOT NULL DEFAULT 0,
      allowances REAL NOT NULL DEFAULT 0,
      incentives REAL NOT NULL DEFAULT 0,
      deductions REAL NOT NULL DEFAULT 0,
      attendance_deduction REAL NOT NULL DEFAULT 0,
      net_pay REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'BANK',
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(staff_id, salary_month)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_code TEXT NOT NULL UNIQUE,
      loan_type TEXT NOT NULL DEFAULT 'INDIVIDUAL',
      branch_id INTEGER REFERENCES branches(id),
      location_id INTEGER REFERENCES locations(id),
      group_id INTEGER,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL,
      dob TEXT DEFAULT '',
      gender TEXT DEFAULT 'FEMALE',
      occupation TEXT DEFAULT '',
      aadhaar_no TEXT DEFAULT '',
      pan_no TEXT DEFAULT '',
      id_proof_type TEXT DEFAULT 'Aadhaar',
      id_proof_number TEXT DEFAULT '',
      photo_data TEXT DEFAULT '',
      kyc_doc_data TEXT DEFAULT '',
      kyc_status TEXT NOT NULL DEFAULT 'PENDING',
      kyc_verified_by INTEGER REFERENCES staff(id),
      nominee_name TEXT DEFAULT '',
      nominee_relation TEXT DEFAULT '',
      nominee_age TEXT DEFAULT '',
      nominee_mobile TEXT DEFAULT '',
      nominee_id_ref TEXT DEFAULT '',
      nominee_address TEXT DEFAULT '',
      guarantor_name TEXT DEFAULT '',
      guarantor_relation TEXT DEFAULT '',
      guarantor_mobile TEXT DEFAULT '',
      guarantor_address TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS groups_master (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_code TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL,
      members_count INTEGER NOT NULL DEFAULT 0,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      location_id INTEGER NOT NULL REFERENCES locations(id),
      leader_customer_id INTEGER REFERENCES customers(id),
      staff_id INTEGER REFERENCES staff(id),
      collection_type TEXT NOT NULL DEFAULT 'WEEKLY',
      collection_day TEXT NOT NULL DEFAULT 'Monday',
      meeting_place TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups_master(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      member_role TEXT NOT NULL DEFAULT 'MEMBER',
      joined_date TEXT NOT NULL DEFAULT (date('now')),
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      UNIQUE(group_id, customer_id)
    );

    CREATE TABLE IF NOT EXISTS schemes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scheme_code TEXT NOT NULL UNIQUE,
      scheme_name TEXT NOT NULL,
      loan_type TEXT NOT NULL DEFAULT 'INDIVIDUAL',
      min_amount REAL NOT NULL DEFAULT 1000,
      max_amount REAL NOT NULL DEFAULT 500000,
      loan_amount REAL NOT NULL DEFAULT 10000,
      interest_type TEXT NOT NULL DEFAULT 'FLAT',
      interest_method TEXT NOT NULL DEFAULT 'POST',
      interest_rate REAL NOT NULL DEFAULT 12,
      tenure INTEGER NOT NULL DEFAULT 12,
      installment_frequency TEXT NOT NULL DEFAULT 'WEEKLY',
      processing_fee_pct REAL NOT NULL DEFAULT 0,
      processing_fees REAL NOT NULL DEFAULT 0,
      insurance_fees REAL NOT NULL DEFAULT 0,
      extra_fees REAL NOT NULL DEFAULT 0,
      savings_enabled INTEGER NOT NULL DEFAULT 0,
      savings_amount REAL NOT NULL DEFAULT 0,
      late_penalty_pct REAL NOT NULL DEFAULT 2.0,
      preclosure_charge_pct REAL NOT NULL DEFAULT 2.0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS scheme_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scheme_id INTEGER NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
      term_no INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      principal REAL NOT NULL,
      interest REAL NOT NULL,
      savings REAL NOT NULL DEFAULT 0,
      total_emi REAL NOT NULL,
      balance REAL NOT NULL,
      UNIQUE(scheme_id, term_no)
    );

    CREATE TABLE IF NOT EXISTS group_loan_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_no TEXT NOT NULL UNIQUE,
      group_id INTEGER NOT NULL REFERENCES groups_master(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      scheme_id INTEGER NOT NULL REFERENCES schemes(id),
      loan_date TEXT NOT NULL,
      total_amount REAL NOT NULL,
      member_count INTEGER NOT NULL,
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_no TEXT NOT NULL UNIQUE,
      loan_category TEXT NOT NULL,
      batch_id INTEGER REFERENCES group_loan_batches(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      location_id INTEGER REFERENCES locations(id),
      group_id INTEGER REFERENCES groups_master(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      scheme_id INTEGER REFERENCES schemes(id),
      scheme_based INTEGER NOT NULL DEFAULT 1,
      staff_id INTEGER REFERENCES staff(id),
      loan_date TEXT NOT NULL,
      first_due_date TEXT DEFAULT '',
      principal_amount REAL NOT NULL,
      interest_type TEXT NOT NULL DEFAULT 'FLAT',
      interest_method TEXT NOT NULL DEFAULT 'POST',
      interest_rate REAL NOT NULL,
      tenure INTEGER NOT NULL,
      installment_frequency TEXT NOT NULL,
      installment_amount REAL NOT NULL,
      processing_fee REAL NOT NULL DEFAULT 0,
      insurance_fee REAL NOT NULL DEFAULT 0,
      extra_fee REAL NOT NULL DEFAULT 0,
      savings_per_term REAL NOT NULL DEFAULT 0,
      net_disbursement REAL NOT NULL DEFAULT 0,
      total_interest REAL NOT NULL DEFAULT 0,
      total_savings REAL NOT NULL DEFAULT 0,
      total_repayable REAL NOT NULL DEFAULT 0,
      outstanding_principal REAL NOT NULL DEFAULT 0,
      outstanding_interest REAL NOT NULL DEFAULT 0,
      savings_balance REAL NOT NULL DEFAULT 0,
      penalty_balance REAL NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'PENDING',
      approval_remarks TEXT DEFAULT '',
      disbursement_status TEXT NOT NULL DEFAULT 'PENDING',
      disbursement_mode TEXT DEFAULT 'CASH',
      disbursement_date TEXT DEFAULT '',
      disbursement_ref TEXT DEFAULT '',
      loan_status TEXT NOT NULL DEFAULT 'PENDING',
      created_by INTEGER REFERENCES staff(id),
      approved_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loan_installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      installment_no INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      principal_due REAL NOT NULL,
      interest_due REAL NOT NULL,
      savings_due REAL NOT NULL DEFAULT 0,
      total_due REAL NOT NULL,
      paid_principal REAL NOT NULL DEFAULT 0,
      paid_interest REAL NOT NULL DEFAULT 0,
      paid_savings REAL NOT NULL DEFAULT 0,
      paid_penalty REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING',
      paid_date TEXT DEFAULT '',
      UNIQUE(loan_id, installment_no)
    );

    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT NOT NULL UNIQUE,
      batch_receipt_no TEXT DEFAULT '',
      request_id TEXT UNIQUE,
      loan_id INTEGER NOT NULL REFERENCES loans(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      group_id INTEGER REFERENCES groups_master(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      collected_by INTEGER REFERENCES staff(id),
      collection_date TEXT NOT NULL,
      due_installment_no INTEGER DEFAULT 1,
      paid_amount REAL NOT NULL,
      principal_amount REAL NOT NULL,
      interest_amount REAL NOT NULL,
      savings_amount REAL NOT NULL DEFAULT 0,
      penalty_amount REAL NOT NULL DEFAULT 0,
      advance_amount REAL NOT NULL DEFAULT 0,
      balance_after REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      payment_ref TEXT DEFAULT '',
      is_settlement INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'APPROVED',
      approved_by INTEGER REFERENCES staff(id),
      approved_at TEXT DEFAULT '',
      approval_remarks TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_no TEXT NOT NULL UNIQUE,
      loan_id INTEGER NOT NULL UNIQUE REFERENCES loans(id),
      receipt_no TEXT NOT NULL,
      settlement_date TEXT NOT NULL,
      outstanding_principal REAL NOT NULL,
      outstanding_interest REAL NOT NULL,
      pending_installments INTEGER NOT NULL,
      penalty_amount REAL NOT NULL DEFAULT 0,
      preclosure_charges REAL NOT NULL DEFAULT 0,
      total_settlement_amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      settled_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounting_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_code TEXT NOT NULL UNIQUE,
      ledger_name TEXT NOT NULL,
      account_group TEXT NOT NULL,
      opening_balance REAL NOT NULL DEFAULT 0,
      is_system INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS cash_bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_code TEXT NOT NULL UNIQUE,
      account_name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      branch_id INTEGER REFERENCES branches(id),
      ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      current_balance REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_no TEXT NOT NULL UNIQUE,
      voucher_type TEXT NOT NULL,
      voucher_date TEXT NOT NULL,
      branch_id INTEGER REFERENCES branches(id),
      debit_ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      credit_ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      amount REAL NOT NULL,
      narration TEXT NOT NULL,
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS day_book (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_no TEXT NOT NULL UNIQUE,
      entry_date TEXT NOT NULL,
      branch_id INTEGER REFERENCES branches(id),
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      narration TEXT NOT NULL,
      total_amount REAL NOT NULL,
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(source_type, source_id)
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_book_id INTEGER NOT NULL REFERENCES day_book(id) ON DELETE CASCADE,
      ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      debit_amount REAL NOT NULL DEFAULT 0,
      credit_amount REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS income_expense_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_no TEXT NOT NULL UNIQUE,
      entry_type TEXT NOT NULL,
      branch_id INTEGER REFERENCES branches(id),
      entry_date TEXT NOT NULL,
      ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      payment_ledger_code TEXT NOT NULL REFERENCES accounting_ledgers(ledger_code),
      amount REAL NOT NULL,
      description TEXT NOT NULL,
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fund_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_no TEXT NOT NULL UNIQUE,
      transfer_date TEXT NOT NULL,
      from_account_code TEXT NOT NULL,
      to_account_code TEXT NOT NULL,
      amount REAL NOT NULL,
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_surveys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      survey_code TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      address TEXT DEFAULT '',
      dob TEXT DEFAULT '',
      gender TEXT DEFAULT 'FEMALE',
      occupation TEXT DEFAULT '',
      aadhaar_no TEXT DEFAULT '',
      branch_id INTEGER REFERENCES branches(id),
      location_id INTEGER REFERENCES locations(id),
      staff_id INTEGER REFERENCES staff(id),
      survey_date TEXT NOT NULL,
      monthly_income REAL NOT NULL DEFAULT 0,
      proposed_amount REAL NOT NULL DEFAULT 0,
      loan_purpose TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'VISITED',
      confirmed_at TEXT DEFAULT '',
      converted_group_id INTEGER REFERENCES groups_master(id),
      converted_customer_id INTEGER REFERENCES customers(id),
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS enach_mandates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mandate_code TEXT NOT NULL UNIQUE,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      branch_id INTEGER REFERENCES branches(id),
      bank_name TEXT NOT NULL,
      account_no TEXT NOT NULL,
      ifsc_code TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'SAVINGS',
      max_debit_limit REAL NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL DEFAULT 'WEEKLY',
      umrn TEXT DEFAULT '',
      mandate_status TEXT NOT NULL DEFAULT 'ACTIVE',
      start_date TEXT DEFAULT '',
      end_date TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS enach_debits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code TEXT NOT NULL,
      mandate_id INTEGER NOT NULL REFERENCES enach_mandates(id) ON DELETE CASCADE,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      branch_id INTEGER REFERENCES branches(id),
      scheduled_date TEXT NOT NULL,
      debit_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      bounce_reason TEXT DEFAULT '',
      collection_id INTEGER REFERENCES collections(id),
      processed_by INTEGER REFERENCES staff(id),
      processed_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_meeting_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups_master(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      meeting_date TEXT NOT NULL,
      attendance_status TEXT NOT NULL DEFAULT 'PRESENT',
      remarks TEXT DEFAULT '',
      marked_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(group_id, customer_id, meeting_date)
    );

    CREATE TABLE IF NOT EXISTS member_savings_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups_master(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      branch_id INTEGER REFERENCES branches(id),
      entry_date TEXT NOT NULL,
      entry_type TEXT NOT NULL DEFAULT 'DEPOSIT',
      amount REAL NOT NULL,
      balance_after REAL NOT NULL DEFAULT 0,
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS savings_refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      group_id INTEGER REFERENCES groups_master(id),
      branch_id INTEGER REFERENCES branches(id),
      entry_date TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      payment_ledger_code TEXT NOT NULL,
      remarks TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS penalty_waivers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      waiver_code TEXT NOT NULL UNIQUE,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      installment_id INTEGER REFERENCES loan_installments(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      branch_id INTEGER REFERENCES branches(id),
      overdue_amount REAL NOT NULL DEFAULT 0,
      penalty_amount REAL NOT NULL DEFAULT 0,
      waiver_amount REAL NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING',
      requested_by INTEGER REFERENCES staff(id),
      approved_by INTEGER REFERENCES staff(id),
      decision_remarks TEXT DEFAULT '',
      decided_at TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_name TEXT DEFAULT 'System',
      actor_role TEXT DEFAULT 'SYSTEM',
      branch_id INTEGER,
      module_key TEXT NOT NULL,
      action_type TEXT NOT NULL,
      entity_type TEXT DEFAULT '',
      entity_id TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      recipient_mobile TEXT NOT NULL,
      recipient_name TEXT DEFAULT '',
      loan_no TEXT DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SENT',
      sent_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loan_stage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL,
      stage_label TEXT NOT NULL,
      remarks TEXT DEFAULT '',
      acted_by INTEGER REFERENCES staff(id),
      acted_by_name TEXT DEFAULT 'System',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loan_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      doc_label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      file_data TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      verified_by INTEGER REFERENCES staff(id),
      verified_by_name TEXT DEFAULT '',
      verified_at TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(loan_id, doc_type)
    );

    CREATE TABLE IF NOT EXISTS cash_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_no TEXT NOT NULL UNIQUE,
      transfer_date TEXT NOT NULL,
      transfer_type TEXT NOT NULL DEFAULT 'VAULT_TO_CASHIER',
      from_branch_id INTEGER REFERENCES branches(id),
      to_branch_id INTEGER REFERENCES branches(id),
      amount REAL NOT NULL,
      remarks TEXT DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'PENDING',
      approved_by INTEGER REFERENCES staff(id),
      approved_at TEXT DEFAULT '',
      created_by INTEGER REFERENCES staff(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cash_denominations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tally_date TEXT NOT NULL,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      staff_id INTEGER REFERENCES staff(id),
      d500 INTEGER NOT NULL DEFAULT 0,
      d200 INTEGER NOT NULL DEFAULT 0,
      d100 INTEGER NOT NULL DEFAULT 0,
      d50 INTEGER NOT NULL DEFAULT 0,
      d20 INTEGER NOT NULL DEFAULT 0,
      d10 INTEGER NOT NULL DEFAULT 0,
      coins REAL NOT NULL DEFAULT 0,
      physical_total REAL NOT NULL DEFAULT 0,
      system_cash_balance REAL NOT NULL DEFAULT 0,
      variance_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'MATCHED',
      remarks TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `;
  db.exec(schema);
  db.syncMissingColumns(schema);
  db.prepare('INSERT OR IGNORE INTO collection_calendar_settings (id, skip_sundays) VALUES (1, 1)').run();

  // Add columns required by app workflows to databases created from older schemas.
  ensureColumn('locations', 'branch_id', 'INTEGER REFERENCES branches(id)');
  ensureColumn('groups_master', 'members_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('groups_master', 'staff_id', 'INTEGER REFERENCES staff(id)');
  ensureColumn('groups_master', 'grt_stage', "TEXT NOT NULL DEFAULT 'GRT_1'");
  ensureColumn('groups_master', 'grt_special_flow', "TEXT NOT NULL DEFAULT 'NO'");
  ensureColumn('groups_master', 'grt_remarks', "TEXT DEFAULT ''");
  ensureColumn('groups_master', 'grt_updated_at', "TEXT DEFAULT ''");
  ensureColumn('groups_master', 'grt_gps_lat', 'REAL');
  ensureColumn('groups_master', 'grt_gps_lng', 'REAL');
  ensureColumn('groups_master', 'grt_checked_at', "TEXT DEFAULT ''");
  ensureColumn('customers', 'loan_type', "TEXT NOT NULL DEFAULT 'INDIVIDUAL'");
  ensureColumn('customers', 'group_id', 'INTEGER');
  ensureColumn('customers', 'gender', "TEXT DEFAULT 'FEMALE'");
  ensureColumn('customers', 'aadhaar_no', "TEXT DEFAULT ''");
  ensureColumn('customers', 'pan_no', "TEXT DEFAULT ''");
  ensureColumn('customers', 'kyc_doc_data', "TEXT DEFAULT ''");
  ensureColumn('customers', 'thumb_data', "TEXT DEFAULT ''");
  ensureColumn('customers', 'signature_data', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_age', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_dob', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_id_ref', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_address', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_photo_data', "TEXT DEFAULT ''");
  ensureColumn('customers', 'nominee_signature_data', "TEXT DEFAULT ''");
  ensureColumn('customers', 'gps_lat', 'REAL');
  ensureColumn('customers', 'gps_lng', 'REAL');
  ensureColumn('customers', 'location_address', "TEXT DEFAULT ''");
  ensureColumn('customers', 'gps_captured_at', "TEXT DEFAULT ''");
  ensureColumn('schemes', 'loan_amount', 'REAL NOT NULL DEFAULT 10000');
  ensureColumn('schemes', 'interest_method', "TEXT NOT NULL DEFAULT 'POST'");
  ensureColumn('schemes', 'processing_fees', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('schemes', 'insurance_fees', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('schemes', 'extra_fees', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('schemes', 'savings_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('schemes', 'savings_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('schemes', 'penalty_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'location_id', 'INTEGER REFERENCES locations(id)');
  ensureColumn('loans', 'staff_id', 'INTEGER REFERENCES staff(id)');
  ensureColumn('loans', 'interest_method', "TEXT NOT NULL DEFAULT 'POST'");
  ensureColumn('loans', 'interest_basis', "TEXT NOT NULL DEFAULT 'ANNUAL'");
  ensureColumn('loans', 'monthly_interest_rate', 'REAL DEFAULT 0');
  ensureColumn('loans', 'monthly_style', "TEXT DEFAULT ''");
  ensureColumn('loans', 'insurance_fee', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'extra_fee', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('customers', 'blood_relation', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('loans', 'savings_per_term', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'net_disbursement', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'total_savings', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'savings_balance', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loans', 'first_due_date', "TEXT DEFAULT ''");
  ensureColumn('loans', 'scheme_based', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('loans', 'approval_remarks', "TEXT DEFAULT ''");
  ensureColumn('loans', 'parent_loan_id', 'INTEGER REFERENCES loans(id)');
  ensureColumn('loans', 'is_addon_loan', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('loans', 'customer_signature_data', "TEXT DEFAULT ''");
  ensureColumn('loans', 'customer_thumb_data', "TEXT DEFAULT ''");
  ensureColumn('loans', 'nominee_signature_data', "TEXT DEFAULT ''");
  ensureColumn('loans', 'gps_lat', 'REAL');
  ensureColumn('loans', 'gps_lng', 'REAL');
  ensureColumn('loans', 'gps_captured_at', "TEXT DEFAULT ''");
  ensureColumn('loans', 'location_address', "TEXT DEFAULT ''");
  ensureColumn('loans', 'penalty_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('customer_surveys', 'gps_lat', 'REAL');
  ensureColumn('customer_surveys', 'gps_lng', 'REAL');
  ensureColumn('customer_surveys', 'gps_captured_at', "TEXT DEFAULT ''");
  ensureColumn('loan_installments', 'savings_due', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('loan_installments', 'paid_savings', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('collections', 'batch_receipt_no', "TEXT DEFAULT ''");
  ensureColumn('collections', 'savings_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('collections', 'approval_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn('collections', 'approved_by', 'INTEGER REFERENCES staff(id)');
  ensureColumn('collections', 'approved_at', "TEXT DEFAULT ''");
  ensureColumn('collections', 'approval_remarks', "TEXT DEFAULT ''");
  ensureColumn('collections', 'gps_lat', 'REAL');
  ensureColumn('collections', 'gps_lng', 'REAL');
  ensureColumn('collections', 'gps_captured_at', "TEXT DEFAULT ''");
  ensureColumn('collections', 'reprint_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('collections', 'target_installment_no', 'INTEGER DEFAULT NULL');
  ensureColumn('attendance', 'check_out_time', "TEXT DEFAULT ''");
  ensureColumn('attendance', 'selfie_data', "TEXT DEFAULT ''");
  ensureColumn('attendance', 'gps_lat', 'REAL');
  ensureColumn('attendance', 'gps_lng', 'REAL');
  ensureColumn('attendance', 'location_label', "TEXT DEFAULT ''");
  ensureColumn('attendance', 'punch_source', "TEXT DEFAULT 'WEB'");
  ensureColumn('attendance', 'punched_at', "TEXT DEFAULT ''");
  ensureColumn('staff', 'username', "TEXT DEFAULT ''");
  ensureColumn('staff', 'login_time_from', "TEXT NOT NULL DEFAULT '00:00'");
  ensureColumn('staff', 'login_time_to', "TEXT NOT NULL DEFAULT '23:59'");
  ensureColumn('roles', 'data_scope', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('staff', 'data_scope', "TEXT NOT NULL DEFAULT ''");
  db.ensureLongTextColumns('customers', [
    'photo_data', 'kyc_doc_data', 'thumb_data', 'signature_data', 'nominee_photo_data', 'nominee_signature_data'
  ]);
  db.ensureLongTextColumns('loans', ['customer_signature_data', 'customer_thumb_data', 'nominee_signature_data']);
  db.ensureLongTextColumns('attendance', ['selfie_data']);
  db.ensureLongTextColumns('loan_documents', ['file_data']);
  db.ensureLongTextColumns('audit_logs', ['details_json']);
  db.ensureLongTextColumns('notification_logs', ['message']);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_username_unique ON staff(LOWER(username)) WHERE username != '';");

  // Safely relax NOT NULL on loans.scheme_id for Direct (Scheme Based = No) Individual Loans
  const loanCols = db.prepare('PRAGMA table_info(loans)').all();
  const schemeCol = loanCols.find((c) => c.name === 'scheme_id');
  if (schemeCol && schemeCol.notnull === 1) {
    db.exec('ALTER TABLE loans MODIFY COLUMN scheme_id BIGINT UNSIGNED NULL;');
  }

  // Ensure the 4 standard Micro360 Roles + Default Permissions exist
  const standardRoles = [
    ['SUPER_ADMIN', 'Super Admin', 'Unrestricted access across all branches, screens, and settings'],
    ['MANAGER', 'Manager', 'Branch operations, loan approvals, collections, reports, and staff control'],
    ['OFFICE_STAFF', 'Office Staff', 'Front-desk customer onboarding, loan entry, billing, and reports view'],
    ['COLLECTION_AGENT', 'Collection Agent', 'Field collections, customer lookup, pending follow-ups, and receipts']
  ];
  const upsertRole = db.prepare('INSERT OR IGNORE INTO roles (role_code, role_name, description) VALUES (?, ?, ?)');
  for (const r of standardRoles) {
    upsertRole.run(...r);
  }

  const modules = [
    'dashboard', 'master', 'billing', 'customer', 'entry',
    'pending_list', 'reports', 'accounts', 'staff_role', 'settings'
  ];
  const insertPerm = db.prepare(
    'INSERT OR IGNORE INTO role_permissions (role_id, module_key, can_create, can_view, can_edit, can_delete) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const defaultsByRole = {
    SUPER_ADMIN: () => [1, 1, 1, 1],
    MANAGER: (m) => {
      if (m === 'settings') return [0, 1, 0, 0];
      if (m === 'staff_role') return [1, 1, 1, 0];
      return [1, 1, 1, 0];
    },
    OFFICE_STAFF: (m) => {
      if (['dashboard', 'customer', 'entry', 'billing', 'pending_list', 'reports'].includes(m)) return [1, 1, 1, 0];
      if (m === 'master') return [0, 1, 0, 0];
      return [0, 0, 0, 0];
    },
    COLLECTION_AGENT: (m) => {
      if (['dashboard', 'billing', 'customer', 'entry', 'pending_list'].includes(m)) return [1, 1, 0, 0];
      return [0, 0, 0, 0];
    }
  };

  for (const [rCode] of standardRoles) {
    const roleRow = db.prepare('SELECT id, role_code FROM roles WHERE role_code = ?').get(rCode);
    if (roleRow) {
      for (const mod of modules) {
        const [c, v, e, d] = defaultsByRole[rCode](mod);
        insertPerm.run(roleRow.id, mod, c, v, e, d);
      }
    }
  }

  db.prepare("UPDATE roles SET data_scope = 'ALL_BRANCHES' WHERE role_code = 'SUPER_ADMIN' AND COALESCE(data_scope, '') = ''").run();
  db.prepare("UPDATE roles SET data_scope = 'BRANCH' WHERE role_code IN ('MANAGER', 'OFFICE_STAFF') AND COALESCE(data_scope, '') = ''").run();
  db.prepare("UPDATE roles SET data_scope = 'OWN' WHERE role_code = 'COLLECTION_AGENT' AND COALESCE(data_scope, '') = ''").run();

  // Ensure System Chart of Accounts & Cash/Bank Accounts
  const systemLedgers = [
    ['1001', 'Cash in Hand', 'ASSET', 0],
    ['1002', 'Main Operating Bank', 'ASSET', 0],
    ['1003', 'Branch Cash Vault', 'ASSET', 0],
    ['1201', 'Loan Portfolio Receivable', 'ASSET', 0],
    ['1202', 'Interest Receivable (Accrued)', 'ASSET', 0],
    ['2101', 'Member Savings Payable', 'LIABILITY', 0],
    ['3001', 'Capital & Reserves', 'EQUITY', 0],
    ['4001', 'Loan Interest Income', 'INCOME', 0],
    ['4002', 'Processing Fee Income', 'INCOME', 0],
    ['4003', 'Penalty & Pre-closure Income', 'INCOME', 0],
    ['4004', 'Other Operating Income', 'INCOME', 0],
    ['4005', 'Insurance Fee Income', 'INCOME', 0],
    ['5001', 'Staff & Branch Expenses', 'EXPENSE', 0],
    ['5002', 'Office & Field Travel Expense', 'EXPENSE', 0]
  ];
  const insLedger = db.prepare(
    'INSERT OR IGNORE INTO accounting_ledgers (ledger_code, ledger_name, account_group, opening_balance, is_system) VALUES (?, ?, ?, ?, 1)'
  );
  for (const l of systemLedgers) insLedger.run(...l);

  const accCount = db.prepare('SELECT COUNT(*) AS cnt FROM cash_bank_accounts').get().cnt;
  if (accCount === 0) {
    const insAcc = db.prepare(
      'INSERT INTO cash_bank_accounts (account_code, account_name, account_type, ledger_code, current_balance) VALUES (?, ?, ?, ?, ?)'
    );
    insAcc.run('CASH-MAIN', 'Main Branch Cash Drawer', 'CASH', '1001', 0);
    insAcc.run('BANK-MAIN', 'Main Operating Bank A/C', 'BANK', '1002', 0);
  }

  // Repair legacy RECEIPT vouchers whose cash/bank and income/capital sides were reversed.
  // Swapping journal sides preserves the voucher total and is idempotent because fixed rows no longer match.
  const reversedReceipts = db.prepare(`
    SELECT v.id, v.voucher_no, v.debit_ledger_code, v.credit_ledger_code, v.amount
    FROM vouchers v
    JOIN accounting_ledgers dl ON dl.ledger_code = v.debit_ledger_code
    JOIN accounting_ledgers cl ON cl.ledger_code = v.credit_ledger_code
    WHERE UPPER(v.voucher_type) = 'RECEIPT'
      AND (v.credit_ledger_code IN ('1001', '1002', '1003') OR cl.account_group = 'BANK_ACCOUNT')
      AND v.debit_ledger_code NOT IN ('1001', '1002', '1003')
      AND dl.account_group NOT IN ('BANK_ACCOUNT')
  `).all();
  runInTransaction((tx) => {
    for (const voucher of reversedReceipts) {
      const dayBook = tx.prepare(`SELECT id FROM day_book WHERE source_type = 'VOUCHER_RECEIPT' AND source_id = ?`).get(String(voucher.id));
      if (!dayBook) continue;
      const lines = tx.prepare('SELECT id, debit_amount, credit_amount FROM journal_lines WHERE day_book_id = ?').all(dayBook.id);
      if (lines.length !== 2) continue;
      for (const line of lines) {
        tx.prepare('UPDATE journal_lines SET debit_amount = ?, credit_amount = ? WHERE id = ?')
          .run(Number(line.credit_amount || 0), Number(line.debit_amount || 0), line.id);
      }
      tx.prepare('UPDATE vouchers SET debit_ledger_code = ?, credit_ledger_code = ? WHERE id = ?')
        .run(voucher.credit_ledger_code, voucher.debit_ledger_code, voucher.id);
      tx.prepare('UPDATE cash_bank_accounts SET current_balance = ROUND(current_balance + ?, 2) WHERE ledger_code = ?')
        .run(Number((Number(voucher.amount || 0) * 2).toFixed(2)), voucher.credit_ledger_code);
    }
  });

  // Seed Default Application Settings (INSERT OR IGNORE so upgrades add new setting keys cleanly)
  const insSet = db.prepare('INSERT OR IGNORE INTO app_settings (setting_key, setting_value) VALUES (?, ?)');
  insSet.run('company_profile', JSON.stringify({
    companyName: 'Micro360 Micro Finance Services',
    logoData: '',
    financeType: 'BOTH',
    individualCollectionTypes: {
      DAILY: true,
      WEEKLY: true,
      BIWEEKLY: true,
      MONTHLY: true,
      MONTHLY_REDUCING: true
    }
  }));
  insSet.run('demand_sheet_design', JSON.stringify({
    sheetTitle: 'Center Collection & Demand Sheet',
    showCompanyHeader: true,
    showBranchAddress: true,
    showGstReg: true,
    showDenominationTable: true,
    showGroupLeaderSign: true,
    showCollectionStaffSign: true,
    showManagerSign: true,
    footerNote: 'Verify all collected cash & member signatures before closing the center demand sheet.',
    orientation: 'portrait',
    pageMarginMm: 10
  }));
  insSet.run('loan_settings', JSON.stringify({
    defaultLatePenaltyPct: 2.0,
    defaultPreclosurePct: 2.0,
    gracePeriodDays: 3,
    lateFeeType: 'PCT',
    lateFeeFlat: 100,
    requireKycForDisbursement: true,
    autoApproveGroupLoans: false
  }));
  insSet.run('prefix_settings', JSON.stringify({
    group: 'GRP-',
    customer: 'CUS-',
    groupLoan: 'GL-',
    individualLoan: 'IL-',
    receipt: 'RCP-',
    preclosureReceipt: 'STL-',
    voucher: 'VCH-',
    staff: 'EMP-',
    paddingDigits: 4,
    includeYear: false
  }));
  insSet.run('receipt_design', JSON.stringify({
    headerTitle: 'Micro360 Official Payment Receipt',
    branchHeaderText: 'Empowering Growth Together · Microfinance Division',
    paperSize: '80MM',
    showPrincipalInterest: true,
    showSavings: true,
    showOutstandingBalance: true,
    showStaffName: true,
    footerNote: 'Thank you for your timely installment payment.'
  }));
  insSet.run('language_settings', JSON.stringify({
    defaultLanguage: 'EN',
    allowUserSwitch: true
  }));
  insSet.run('loan_application_design', JSON.stringify({
    formTitle: 'MICRO360 LOAN APPLICATION & SANCTION FORM',
    includeCoApplicant: true,
    includeGuarantor: true,
    includeNominee: true,
    includeKycChecklist: true,
    declarationText: 'I hereby declare that the information provided above is true and complete to the best of my knowledge, and I agree to abide by the Micro360 repayment schedule and terms.',
    authorizedSignatoryLabel: 'Authorized Branch Manager'
  }));
  insSet.run('sms_whatsapp', JSON.stringify({
    enableWhatsappShare: true,
    smsGatewayUrl: '',
    receiptTemplate: 'Micro360 Receipt {{receipt_no}}: Paid {{amount}} for Loan {{loan_no}}. Balance: {{balance}}.'
  }));
  insSet.run('api_integrations', JSON.stringify({
    nachProvider: 'NPCI_SANDBOX',
    nachMode: 'SANDBOX',
    utilityCode: 'NACH00000000012345',
    corporateId: 'MICRO360CORP',
    autoGenerateBatch: true,
    whatsappProvider: 'WA_ME_LINK',
    smsGatewayEnabled: true
  }));

  // Never create business records automatically. Branches, customers, loans,
  // collections, and accounting activity must come from an operator or import.
}

export default db;
