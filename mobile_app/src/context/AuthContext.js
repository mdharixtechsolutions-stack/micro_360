import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch, getAuthToken, setAuthToken } from '../config/api';
import { getOfflineQueue, syncPendingQueue } from '../services/offlineSyncService';

const STORAGE_USER_CACHE = 'micro360_user_profile_cache';
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [screenPermissions, setScreenPermissions] = useState({});
  const [dashboardPermissions, setDashboardPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  const refreshQueueCount = useCallback(async () => {
    const q = await getOfflineQueue();
    setPendingSyncCount(q.filter((i) => i.status !== 'SYNCED').length);
  }, []);

  const restoreSession = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getAuthToken();
      if (!token) {
        setUser(null);
        setPermissions({});
        setScreenPermissions({});
        setDashboardPermissions({});
        return;
      }
      const me = await apiFetch('/auth/me');
      setUser(me.user || null);
      setPermissions(me.permissions || {});
      setScreenPermissions(me.screenPermissions || {});
      setDashboardPermissions(me.dashboardPermissions || {});
      await AsyncStorage.setItem(STORAGE_USER_CACHE, JSON.stringify(me));
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        await setAuthToken(null);
        await AsyncStorage.removeItem(STORAGE_USER_CACHE);
        setUser(null);
        setPermissions({});
        setScreenPermissions({});
        setDashboardPermissions({});
      } else {
        // Network offline fallback: restore cached role/profile if JWT exists locally
        const cachedRaw = await AsyncStorage.getItem(STORAGE_USER_CACHE);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          setUser(cached.user || null);
          setPermissions(cached.permissions || {});
          setScreenPermissions(cached.screenPermissions || {});
          setDashboardPermissions(cached.dashboardPermissions || {});
        }
      }
    } finally {
      await refreshQueueCount();
      setLoading(false);
    }
  }, [refreshQueueCount]);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  const login = useCallback(
    async (username, password, branchId = '') => {
      const res = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: String(username || '').trim(), password, branchId, requireBranchMatch: true })
      });
      await setAuthToken(res.token);
      setUser(res.user);
      setPermissions(res.permissions || {});
      setScreenPermissions(res.screenPermissions || {});
      setDashboardPermissions(res.dashboardPermissions || {});
      await AsyncStorage.setItem(STORAGE_USER_CACHE, JSON.stringify(res));
      await refreshQueueCount();
      return res.user;
    },
    [refreshQueueCount]
  );

  const logout = useCallback(async () => {
    await setAuthToken(null);
    await AsyncStorage.removeItem(STORAGE_USER_CACHE);
    setUser(null);
    setPermissions({});
    setScreenPermissions({});
    setDashboardPermissions({});
  }, []);

  const syncAllOffline = useCallback(async () => {
    const result = await syncPendingQueue();
    await refreshQueueCount();
    return result;
  }, [refreshQueueCount]);

  const roleCode = String(user?.role_code || '').toUpperCase();
  const isAdmin = ['SUPER_ADMIN', 'MANAGER'].includes(roleCode);
  const isSupervisor = isAdmin;
  const isAgent = Boolean(user) && !isAdmin;
  const dataScope = String(user?.data_scope || (isAgent ? 'OWN' : 'BRANCH')).toUpperCase();

  const hasPermission = useCallback(
    (moduleKey, action = 'view') => {
      if (roleCode === 'SUPER_ADMIN') return true;
      return Boolean(permissions?.[moduleKey]?.[action]);
    },
    [permissions, roleCode]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        roleCode,
        isAdmin,
        isSupervisor,
        isAgent,
        dataScope,
        permissions,
        screenPermissions,
        dashboardPermissions,
        hasPermission,
        loading,
        pendingSyncCount,
        refreshQueueCount,
        syncAllOffline,
        login,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
