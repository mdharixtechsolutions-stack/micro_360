import React, { useState, useEffect } from 'react';
import {
  UserCheck, Lock, Building2, Eye, EyeOff, PhoneCall, Mail,
  Sparkles, ArrowRight
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../utils/api.js';
import { AlertBanner } from '../components/UiPrimitives.jsx';

const LOGIN_BG_PHOTO = '/src/assets/images/microfinance_women_group_1797304163806.jpg';

function Micro360Emblem() {
  return (
    <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-lg shadow-blue-700/30 border border-white/40">
      <svg viewBox="0 0 64 64" className="w-8 h-8" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M10 24L32 11L54 24H10Z" fill="#FFFFFF" fillOpacity="0.22" stroke="#FFFFFF" strokeWidth="2.4" strokeLinejoin="round" />
        <rect x="14" y="24" width="36" height="24" rx="4" fill="#FFFFFF" fillOpacity="0.14" stroke="#FFFFFF" strokeWidth="2.2" />
        <rect x="10" y="48" width="44" height="5" rx="2.5" fill="#FFFFFF" />
        <circle cx="32" cy="36" r="9.5" fill="#1D4ED8" stroke="#FFFFFF" strokeWidth="2" />
        <path
          d="M28.5 31.5H35.5M28.5 34.5H35.5M32.8 31.5C34 31.5 34.6 32.3 34.6 33.1C34.6 34.3 33.5 35.1 31.8 35.1H28.8L34.2 41"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export default function LoginPage({ onAuthenticated }) {
  const [checking, setChecking] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [branches, setBranches] = useState([]);
  const [branding, setBranding] = useState({ companyName: 'Micro360 Microfinance ERP', logoData: '' });
  const [logoFailed, setLogoFailed] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [setupForm, setSetupForm] = useState({
    fullName: '',
    username: '',
    mobile: '',
    email: '',
    password: '',
    confirmPassword: ''
  });

  const [loginForm, setLoginForm] = useState({
    username: '',
    password: '',
    branchId: ''
  });

  useEffect(() => {
    apiFetch('/auth/status')
      .then((res) => {
        setNeedsInitialSetup(Boolean(res.needsInitialSetup));
        if (res.branding) {
          setBranding(res.branding);
          setLogoFailed(false);
        }
        const brs = res.branches || [];
        setBranches(brs);
        if (brs.length > 0) {
          setLoginForm((prev) => ({ ...prev, branchId: String(brs[0].id) }));
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setChecking(false));
  }, []);

  async function handleSetupAdmin(e) {
    e.preventDefault();
    setError('');
    if (setupForm.password !== setupForm.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: setupForm.fullName,
          username: setupForm.username || setupForm.mobile,
          mobile: setupForm.mobile,
          email: setupForm.email,
          password: setupForm.password
        })
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.permissions, res.screenPermissions, '');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    setError('');
    if (!loginForm.username.trim() || !loginForm.password) {
      setError('Please enter your Username / Staff ID and Password.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: loginForm.username.trim(),
          password: loginForm.password,
          branchId: loginForm.branchId,
          requireBranchMatch: true
        })
      });
      setAuthToken(res.token);
      onAuthenticated(
        res.user,
        res.permissions,
        res.screenPermissions,
        res.selectedBranchId || loginForm.branchId || ''
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (checking) {
    return (
      <div className="min-h-screen w-full bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 flex items-center justify-center text-base font-semibold text-white">
        Connecting to Micro360 workspace...
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-0 h-[100dvh] w-full flex items-center justify-center p-3 sm:p-6 overflow-hidden bg-gradient-to-br from-blue-950 via-slate-900 to-indigo-950">
      {/* Full-Viewport Background Image */}
      {!bgFailed && (
        <img
          src={LOGIN_BG_PHOTO}
          alt="Women self-help microfinance group collaborating"
          referrerPolicy="no-referrer"
          onError={() => setBgFailed(true)}
          className="fixed inset-0 w-full h-full object-cover object-center brightness-100 contrast-105 select-none pointer-events-none"
        />
      )}

      {/* Subtle measured backdrop scrim so photo stays visible while card maintains contrast */}
      <div className="fixed inset-0 bg-slate-950/35 pointer-events-none" />
      <div className="fixed inset-0 bg-gradient-to-b from-blue-950/30 via-transparent to-slate-950/55 pointer-events-none" />

      {/* Centered Translucent Glassmorphism Login Card */}
      <div
        className={`login-card-scroll relative z-10 w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain ${
          needsInitialSetup ? 'max-w-lg' : 'max-w-md'
        } rounded-3xl p-4 sm:p-8 border border-white/60 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.55)] backdrop-blur-lg space-y-4 sm:space-y-5`}
        style={{
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          backgroundColor: 'rgba(255, 255, 255, 0.80)'
        }}
      >
        {/* Brand Header */}
        <div className="text-center space-y-2.5">
          {branding?.logoData && !logoFailed ? (
            <img
              src={branding.logoData}
              alt={branding.companyName || 'Company Logo'}
              onError={() => setLogoFailed(true)}
              className="mx-auto w-16 h-16 rounded-2xl object-contain bg-white p-1 shadow-lg border border-white/80"
            />
          ) : (
            <Micro360Emblem />
          )}
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-blue-700">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{branding?.companyName || 'Micro360 Microfinance ERP'}</span>
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {needsInitialSetup ? 'Initial Super Admin Setup' : 'Staff Portal Sign In'}
            </h1>
            <p className="text-sm font-medium text-slate-700">
              {needsInitialSetup
                ? 'Configure the primary Super Admin account to launch Micro360'
                : 'Sign in with your Staff ID or Username assigned by administration'}
            </p>
          </div>
        </div>

        <AlertBanner type="error" message={error} onDismiss={() => setError('')} />

        {needsInitialSetup ? (
          <form onSubmit={handleSetupAdmin} className="space-y-3.5">
            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1">Full Name</label>
              <input
                required
                value={setupForm.fullName}
                onChange={(e) => setSetupForm({ ...setupForm, fullName: e.target.value })}
                placeholder="e.g. Karthikeyan V"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1">Username</label>
                <input
                  required
                  value={setupForm.username}
                  onChange={(e) => setSetupForm({ ...setupForm, username: e.target.value })}
                  placeholder="e.g. admin"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1">Mobile Number</label>
                <input
                  required
                  value={setupForm.mobile}
                  onChange={(e) => setSetupForm({ ...setupForm, mobile: e.target.value })}
                  placeholder="10-digit mobile"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl font-mono-num bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1">Email (Optional)</label>
              <input
                type="email"
                value={setupForm.email}
                onChange={(e) => setSetupForm({ ...setupForm, email: e.target.value })}
                placeholder="admin@micro360.in"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1">Password (min 6)</label>
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  minLength={6}
                  value={setupForm.password}
                  onChange={(e) => setSetupForm({ ...setupForm, password: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1">Confirm Password</label>
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  minLength={6}
                  value={setupForm.confirmPassword}
                  onChange={(e) => setSetupForm({ ...setupForm, confirmPassword: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300/80 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 text-base font-bold text-white bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 rounded-xl shadow-lg shadow-blue-700/30 disabled:opacity-50 transition-all inline-flex items-center justify-center gap-2"
            >
              <span>{loading ? 'Creating Super Admin...' : 'Create Super Admin & Enter Micro360'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="login-username" className="block text-sm font-semibold text-slate-800 mb-1.5">
                Username or Staff ID
              </label>
              <div className="relative">
                <UserCheck className="w-4.5 h-4.5 text-blue-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-username"
                  required
                  autoComplete="username"
                  value={loginForm.username}
                  onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                  placeholder="Enter Username or Staff ID (e.g. EMP-0001)"
                  className="w-full pl-11 pr-3.5 py-3 text-sm font-medium border border-slate-300/85 rounded-xl bg-white/90 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600 transition-all"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-semibold text-slate-800 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4.5 h-4.5 text-blue-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  required
                  autoComplete="current-password"
                  type={showPassword ? 'text' : 'password'}
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  placeholder="Enter your password"
                  className="w-full pl-11 pr-11 py-3 text-sm font-medium border border-slate-300/85 rounded-xl bg-white/90 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-blue-700 p-1 rounded"
                >
                  {showPassword ? <EyeOff className="w-4.5 h-4.5" /> : <Eye className="w-4.5 h-4.5" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="login-branch" className="block text-sm font-semibold text-slate-800 mb-1.5">
                Assigned Branch
              </label>
              <div className="relative">
                <Building2 className="w-4.5 h-4.5 text-blue-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="login-branch"
                  value={loginForm.branchId}
                  onChange={(e) => setLoginForm({ ...loginForm, branchId: e.target.value })}
                  className="w-full pl-11 pr-3.5 py-3 text-sm font-medium border border-slate-300/85 rounded-xl bg-white/90 text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600 transition-all"
                >
                  <option value="">All Branches (Super Admin / Global)</option>
                  {branches.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.branch_name} ({b.branch_code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 text-base font-bold text-white bg-gradient-to-r from-blue-600 via-blue-700 to-indigo-700 hover:from-blue-700 hover:to-indigo-800 rounded-xl shadow-lg shadow-blue-700/30 disabled:opacity-50 transition-all inline-flex items-center justify-center gap-2 mt-1"
            >
              <span>{loading ? 'Verifying Credentials...' : 'Sign In to Micro360'}</span>
              <ArrowRight className="w-4.5 h-4.5" />
            </button>
          </form>
        )}

        {/* Support Desk Footer */}
        <div className="pt-3.5 border-t border-slate-900/10 text-center space-y-1">
          <div className="text-xs font-bold text-slate-700">Need Help? Micro360 Support Desk</div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-1">
              <PhoneCall className="w-3.5 h-3.5 text-blue-700" />
              +91 44 2815 0000
            </span>
            <span className="inline-flex items-center gap-1">
              <Mail className="w-3.5 h-3.5 text-blue-700" />
              support@micro360.in
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
