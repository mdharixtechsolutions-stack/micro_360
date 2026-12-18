# Micro360 Microfinance ERP — React Native Android App

Plain JavaScript React Native mobile application (`com.micro360.mobile`) wired to the Micro360 Node.js/Express REST APIs (`/api/*`).

## Features
- **Authentication & Server Configuration**: Username/password login with configurable server URL, persistent JWT session via `AsyncStorage`, and server-enforced `OWN` / `BRANCH` / `ALL_BRANCHES` data visibility scoping.
- **Admin Console** (`SUPER_ADMIN` / `MANAGER`):
  - Real-time Portfolio KPIs & Monthly Interest (Flat) metrics (`/api/dashboard`)
  - Approval Center for Pending Group Loans, Individual Loans, and Collections (`/api/approvals/summary`, `/api/loans/:id/approve`, `/api/collections/:id/approve`)
  - Operations Lookup: Customer Passbook ledger viewer, 7-step Loan Stage Tracker & 6-doc KYC status, and Branch/Vault Cash Transfers approval (`/api/loans/:id/passbook`, `/api/loans/:id/stages-docs`, `/api/accounts/cash-transfers`)
  - Financial Reports summary (`/api/reports/bill_reports`, `/api/reports/principal_outstanding`, `/api/reports/interest_outstanding`)
- **Collection Agent & Field Staff App**:
  - Assigned Collection Route & Member Dues (`/api/billing/group-sheet/:id`, `/api/billing/individual-sheet`)
  - Spot EMI & **Monthly Interest (Flat)** Billing with separate Interest + Part-Principal split, WhatsApp/Bluetooth thermal receipt formatter, and automatic **AsyncStorage Offline Queue** fallback (`/api/billing/collect-batch`)
  - Field Survey Entry & GPS Tagging (`/api/surveys`)
  - Live Selfie & GPS Geo-Attendance Punch-In/Out (`/api/attendance/selfie-punch`)
  - End-of-Day Physical Cash Denomination Calculator & Tally (`/api/accounts/cash-denominations`)

## Running & Building Release APK on Android
```bash
cd mobile_app
npm install
npm run android
```

To build a release `.apk` served directly by the backend at `GET /api/download-app`:
```bash
# macOS / Linux
cd mobile_app/android && ./gradlew assembleRelease

# Windows PowerShell / CMD
cd mobile_app\android && .\gradlew.bat assembleRelease
```
The compiled binary at `mobile_app/android/app/build/outputs/apk/release/app-release.apk` is automatically served as `Micro360-Mobile-App.apk` (`application/vnd.android.package-archive`).
