-- ============================================================================
-- Micro360 Multi-Branch Microfinance ERP - MySQL 8.0+ Schema
-- Supports Group Loans (JLG/SHG) & Individual Loans, Editable Scheme
-- Repayment Schedules, Customer Auto-Linking, EMI & Savings Collection,
-- Pre-Closure/Foreclosure, and Double-Entry Accounting (Ledgers & Vouchers)
-- ============================================================================

CREATE DATABASE IF NOT EXISTS micro_360
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE micro_360;

-- 1. BRANCHES
CREATE TABLE IF NOT EXISTS branches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  branch_code VARCHAR(20) NOT NULL UNIQUE,
  branch_name VARCHAR(120) NOT NULL,
  address TEXT,
  contact_number VARCHAR(20),
  manager_name VARCHAR(120),
  receipt_prefix VARCHAR(16) NOT NULL DEFAULT 'M360',
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 2. ROLES & PERMISSIONS (RBAC)
CREATE TABLE IF NOT EXISTS roles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_code VARCHAR(40) NOT NULL UNIQUE,
  role_name VARCHAR(80) NOT NULL,
  description VARCHAR(255),
  is_system TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS role_permissions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id BIGINT UNSIGNED NOT NULL,
  module_key VARCHAR(50) NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 0,
  can_create TINYINT(1) NOT NULL DEFAULT 0,
  can_edit TINYINT(1) NOT NULL DEFAULT 0,
  can_delete TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_role_module (role_id, module_key),
  CONSTRAINT fk_perm_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 3. STAFF / USERS
CREATE TABLE IF NOT EXISTS staff (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_code VARCHAR(30) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  mobile VARCHAR(20) NOT NULL UNIQUE,
  email VARCHAR(120) NULL,
  branch_id BIGINT UNSIGNED NULL,
  role_id BIGINT UNSIGNED NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  joined_date DATE NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_staff_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_staff_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

-- 4. LOCATIONS / CENTERS MASTER
CREATE TABLE IF NOT EXISTS locations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  location_code VARCHAR(30) NOT NULL UNIQUE,
  branch_id BIGINT UNSIGNED NULL,
  location_name VARCHAR(120) NOT NULL,
  state VARCHAR(80) NOT NULL,
  district VARCHAR(80) NOT NULL,
  city VARCHAR(80) NOT NULL,
  pincode VARCHAR(16) NOT NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_loc_branch (branch_id),
  CONSTRAINT fk_loc_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB;

-- 5. CUSTOMERS & KYC / DOCUMENT UPLOADS
CREATE TABLE IF NOT EXISTS customers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_code VARCHAR(30) NOT NULL UNIQUE,
  loan_type ENUM('GROUP', 'INDIVIDUAL') NOT NULL DEFAULT 'INDIVIDUAL',
  branch_id BIGINT UNSIGNED NULL,
  location_id BIGINT UNSIGNED NULL,
  group_id BIGINT UNSIGNED NULL,
  full_name VARCHAR(120) NOT NULL,
  dob DATE NULL,
  gender ENUM('FEMALE', 'MALE', 'OTHER') NOT NULL DEFAULT 'FEMALE',
  mobile VARCHAR(20) NOT NULL UNIQUE,
  occupation VARCHAR(80),
  aadhaar_no VARCHAR(20) NULL,
  pan_no VARCHAR(16) NULL,
  photo_data LONGTEXT NULL,
  kyc_doc_data LONGTEXT NULL,
  address TEXT NOT NULL,
  kyc_status ENUM('PENDING', 'VERIFIED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  nominee_name VARCHAR(120) NULL,
  nominee_relation VARCHAR(60) NULL,
  nominee_mobile VARCHAR(20) NULL,
  guarantor_name VARCHAR(120) NULL,
  guarantor_relation VARCHAR(60) NULL,
  guarantor_mobile VARCHAR(20) NULL,
  guarantor_address TEXT NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_cust_branch_loc (branch_id, location_id),
  CONSTRAINT fk_cust_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_cust_loc FOREIGN KEY (location_id) REFERENCES locations(id)
) ENGINE=InnoDB;

-- 6. GROUPS MASTER & MEMBERS
CREATE TABLE IF NOT EXISTS groups_master (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  group_code VARCHAR(30) NOT NULL UNIQUE,
  group_name VARCHAR(120) NOT NULL,
  members_count INT NOT NULL DEFAULT 0,
  branch_id BIGINT UNSIGNED NOT NULL,
  location_id BIGINT UNSIGNED NOT NULL,
  leader_customer_id BIGINT UNSIGNED NULL,
  collection_type ENUM('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY') NOT NULL DEFAULT 'WEEKLY',
  collection_day VARCHAR(20) NOT NULL DEFAULT 'Monday',
  meeting_place VARCHAR(120) NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_grp_branch_loc (branch_id, location_id),
  CONSTRAINT fk_grp_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_grp_loc FOREIGN KEY (location_id) REFERENCES locations(id),
  CONSTRAINT fk_grp_leader FOREIGN KEY (leader_customer_id) REFERENCES customers(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS group_members (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  member_role ENUM('LEADER', 'MEMBER') NOT NULL DEFAULT 'MEMBER',
  joined_date DATE NOT NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  UNIQUE KEY uq_group_customer (group_id, customer_id),
  CONSTRAINT fk_gm_group FOREIGN KEY (group_id) REFERENCES groups_master(id) ON DELETE CASCADE,
  CONSTRAINT fk_gm_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 7. SCHEME MASTER & EDITABLE REPAYMENT SCHEDULE TEMPLATE
CREATE TABLE IF NOT EXISTS schemes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scheme_code VARCHAR(30) NOT NULL UNIQUE,
  scheme_name VARCHAR(120) NOT NULL,
  loan_type ENUM('GROUP', 'INDIVIDUAL') NOT NULL DEFAULT 'INDIVIDUAL',
  interest_type ENUM('FLAT', 'IRR') NOT NULL DEFAULT 'FLAT',
  interest_method ENUM('POST', 'PRE') NOT NULL DEFAULT 'POST',
  frequency ENUM('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY') NOT NULL DEFAULT 'WEEKLY',
  loan_amount DECIMAL(12,2) NOT NULL,
  interest_rate DECIMAL(6,2) NOT NULL,
  total_terms INT NOT NULL,
  processing_fees DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  insurance_fees DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  savings_enabled TINYINT(1) NOT NULL DEFAULT 0,
  savings_amount DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  late_penalty_pct DECIMAL(5,2) NOT NULL DEFAULT 2.00,
  preclosure_charge_pct DECIMAL(5,2) NOT NULL DEFAULT 2.00,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS scheme_schedules (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scheme_id BIGINT UNSIGNED NOT NULL,
  term_no INT NOT NULL,
  due_date DATE NOT NULL,
  principal DECIMAL(12,2) NOT NULL,
  interest DECIMAL(12,2) NOT NULL,
  savings DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_emi DECIMAL(12,2) NOT NULL,
  balance DECIMAL(12,2) NOT NULL,
  UNIQUE KEY uq_scheme_term (scheme_id, term_no),
  CONSTRAINT fk_ss_scheme FOREIGN KEY (scheme_id) REFERENCES schemes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 8. LOANS & INSTALLMENT SCHEDULES
CREATE TABLE IF NOT EXISTS group_loan_batches (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  voucher_no VARCHAR(40) NOT NULL UNIQUE,
  group_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  scheme_id BIGINT UNSIGNED NOT NULL,
  loan_date DATE NOT NULL,
  total_amount DECIMAL(14,2) NOT NULL,
  member_count INT NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_glb_group FOREIGN KEY (group_id) REFERENCES groups_master(id),
  CONSTRAINT fk_glb_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_glb_scheme FOREIGN KEY (scheme_id) REFERENCES schemes(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS loans (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  loan_no VARCHAR(40) NOT NULL UNIQUE,
  loan_category ENUM('GROUP', 'INDIVIDUAL') NOT NULL,
  batch_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  location_id BIGINT UNSIGNED NULL,
  group_id BIGINT UNSIGNED NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  scheme_id BIGINT UNSIGNED NULL,
  loan_date DATE NOT NULL,
  principal_amount DECIMAL(12,2) NOT NULL,
  interest_type ENUM('FLAT', 'IRR') NOT NULL DEFAULT 'FLAT',
  interest_method ENUM('POST', 'PRE') NOT NULL DEFAULT 'POST',
  interest_rate DECIMAL(6,2) NOT NULL,
  tenure INT NOT NULL,
  installment_frequency ENUM('DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY') NOT NULL DEFAULT 'WEEKLY',
  installment_amount DECIMAL(12,2) NOT NULL,
  processing_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  insurance_fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  savings_per_term DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  net_disbursement DECIMAL(12,2) NOT NULL,
  total_interest DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_savings DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_repayable DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  outstanding_principal DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  outstanding_interest DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  savings_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  approval_status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'APPROVED',
  disbursement_status ENUM('PENDING', 'DISBURSED') NOT NULL DEFAULT 'DISBURSED',
  disbursement_mode ENUM('CASH', 'UPI', 'BANK') NOT NULL DEFAULT 'CASH',
  disbursement_date DATE NULL,
  disbursement_ref VARCHAR(80) NULL,
  loan_status ENUM('PENDING', 'ACTIVE', 'OVERDUE', 'CLOSED', 'REJECTED') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NULL,
  approved_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_loans_freq_status (installment_frequency, loan_status),
  CONSTRAINT fk_loans_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_loans_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  CONSTRAINT fk_loans_group FOREIGN KEY (group_id) REFERENCES groups_master(id),
  CONSTRAINT fk_loans_scheme FOREIGN KEY (scheme_id) REFERENCES schemes(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS loan_installments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  loan_id BIGINT UNSIGNED NOT NULL,
  installment_no INT NOT NULL,
  due_date DATE NOT NULL,
  principal_due DECIMAL(12,2) NOT NULL,
  interest_due DECIMAL(12,2) NOT NULL,
  savings_due DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_due DECIMAL(12,2) NOT NULL,
  paid_principal DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  paid_interest DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  paid_savings DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  status ENUM('PENDING', 'PARTIAL', 'PAID') NOT NULL DEFAULT 'PENDING',
  paid_date DATE NULL,
  UNIQUE KEY uq_loan_inst (loan_id, installment_no),
  CONSTRAINT fk_li_loan FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 9. EMI COLLECTIONS & PRE-CLOSURE SETTLEMENTS
CREATE TABLE IF NOT EXISTS collections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  receipt_no VARCHAR(45) NOT NULL UNIQUE,
  batch_receipt_no VARCHAR(45) NULL,
  request_id VARCHAR(64) NULL UNIQUE,
  loan_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  collected_by BIGINT UNSIGNED NULL,
  collection_date DATE NOT NULL,
  due_installment_no INT NOT NULL DEFAULT 1,
  paid_amount DECIMAL(12,2) NOT NULL,
  principal_amount DECIMAL(12,2) NOT NULL,
  interest_amount DECIMAL(12,2) NOT NULL,
  savings_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  penalty_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  balance_after DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  payment_mode ENUM('CASH', 'UPI', 'BANK') NOT NULL DEFAULT 'CASH',
  payment_ref VARCHAR(80) NULL,
  is_settlement TINYINT(1) NOT NULL DEFAULT 0,
  remarks VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_col_loan FOREIGN KEY (loan_id) REFERENCES loans(id),
  CONSTRAINT fk_col_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  CONSTRAINT fk_col_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS settlements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  settlement_no VARCHAR(45) NOT NULL UNIQUE,
  loan_id BIGINT UNSIGNED NOT NULL UNIQUE,
  receipt_no VARCHAR(45) NOT NULL,
  settlement_date DATE NOT NULL,
  outstanding_principal DECIMAL(12,2) NOT NULL,
  outstanding_interest DECIMAL(12,2) NOT NULL,
  pending_installments INT NOT NULL,
  penalty_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  preclosure_charges DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_settlement_amount DECIMAL(12,2) NOT NULL,
  payment_mode ENUM('CASH', 'UPI', 'BANK') NOT NULL DEFAULT 'CASH',
  settled_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_set_loan FOREIGN KEY (loan_id) REFERENCES loans(id)
) ENGINE=InnoDB;

-- 10. DOUBLE-ENTRY ACCOUNTING (Ledgers, Vouchers, Journal Entries)
CREATE TABLE IF NOT EXISTS accounting_ledgers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ledger_code VARCHAR(20) NOT NULL UNIQUE,
  ledger_name VARCHAR(120) NOT NULL,
  account_group ENUM('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE') NOT NULL,
  opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  is_system TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS vouchers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  voucher_no VARCHAR(45) NOT NULL UNIQUE,
  voucher_type ENUM('PAYMENT', 'RECEIPT', 'CONTRA', 'JOURNAL') NOT NULL,
  voucher_date DATE NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  debit_ledger_code VARCHAR(20) NOT NULL,
  credit_ledger_code VARCHAR(20) NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  narration VARCHAR(255) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS journal_entries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  voucher_no VARCHAR(45) NOT NULL UNIQUE,
  entry_date DATE NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  source_type VARCHAR(40) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  narration VARCHAR(255) NOT NULL,
  total_amount DECIMAL(14,2) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_je_source (source_type, source_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS journal_lines (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  journal_entry_id BIGINT UNSIGNED NOT NULL,
  ledger_code VARCHAR(20) NOT NULL,
  debit_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  credit_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  CONSTRAINT fk_jl_entry FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
  CONSTRAINT fk_jl_ledger FOREIGN KEY (ledger_code) REFERENCES accounting_ledgers(ledger_code)
) ENGINE=InnoDB;
