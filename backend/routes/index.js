const express = require('express');
const { authenticate, authorize, requireRoles } = require('../middleware/auth');
const authController = require('../controllers/authController');
const loanController = require('../controllers/loanController');
const billingController = require('../controllers/billingController');
const mobileController = require('../controllers/mobileController');

const router = express.Router();

// Public Auth
router.post('/auth/login', authController.login);

// Loan Entry & Approvals (Web & Mobile Admin)
router.get('/loans/group/:groupId/members', authenticate, authorize('entry', 'can_view'), loanController.getGroupMembersForEntry);
router.post('/loans/group', authenticate, authorize('entry', 'can_create'), loanController.createGroupLoan);
router.post('/loans/individual', authenticate, authorize('entry', 'can_create'), loanController.createIndividualLoan);
router.post('/loans/:loanId/decision', authenticate, authorize('pending_list', 'can_approve'), loanController.decideLoanApproval);

// EMI Billing & Receipts
router.get('/billing/group/:groupId/sheet', authenticate, authorize('billing', 'can_view'), billingController.getGroupCollectionSheet);
router.post('/billing/collect', authenticate, authorize('billing', 'can_create'), billingController.collectEmiPayment);

// Flutter Companion App Endpoints
router.get('/mobile/agent/today', authenticate, requireRoles('COLLECTION_AGENT', 'BRANCH_MANAGER', 'SUPER_ADMIN'), mobileController.getAgentTodayRoute);
router.post('/mobile/agent/sync', authenticate, requireRoles('COLLECTION_AGENT', 'BRANCH_MANAGER', 'SUPER_ADMIN'), mobileController.syncOfflineCollections);
router.post('/mobile/agent/handover', authenticate, requireRoles('COLLECTION_AGENT'), mobileController.submitCashHandover);

router.get('/mobile/admin/overview', authenticate, requireRoles('SUPER_ADMIN', 'BRANCH_MANAGER'), mobileController.getAdminMobileOverview);
router.post('/mobile/admin/handovers/:handoverId/verify', authenticate, requireRoles('SUPER_ADMIN', 'BRANCH_MANAGER'), mobileController.verifyCashHandover);

module.exports = router;
