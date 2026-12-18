import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../config/api';

const QUEUE_KEY = 'micro360_offline_sync_queue_v1';

export async function getOfflineQueue() {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveOfflineQueue(list) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
}

export async function enqueueOfflineItem(item) {
  const queue = await getOfflineQueue();
  const entry = {
    id: `${item.type || 'TASK'}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    createdAt: new Date().toISOString(),
    status: 'PENDING',
    lastError: '',
    ...item
  };
  queue.unshift(entry);
  await saveOfflineQueue(queue);
  return entry;
}

export async function enqueueOfflineCollection(payload, label = 'Offline Spot Collection') {
  return enqueueOfflineItem({
    type: 'SPOT_COLLECTION',
    title: label,
    endpoint: '/billing/collect-batch',
    method: 'POST',
    payload
  });
}

export async function enqueueOfflineAttendance(payload, label = 'Offline Selfie Attendance') {
  return enqueueOfflineItem({
    type: 'SELFIE_ATTENDANCE',
    title: label,
    endpoint: '/attendance/selfie-punch',
    method: 'POST',
    payload
  });
}

export async function removeOfflineItem(id) {
  const queue = await getOfflineQueue();
  const next = queue.filter((q) => q.id !== id);
  await saveOfflineQueue(next);
  return next;
}

export async function clearSyncedOfflineItems() {
  const queue = await getOfflineQueue();
  const next = queue.filter((q) => q.status !== 'SYNCED');
  await saveOfflineQueue(next);
  return next;
}

export async function syncPendingQueue() {
  const queue = await getOfflineQueue();
  let syncedCount = 0;
  let failedCount = 0;
  const updated = [];

  for (const entry of queue) {
    if (entry.status === 'SYNCED') {
      updated.push(entry);
      continue;
    }
    try {
      await apiFetch(entry.endpoint, {
        method: entry.method || 'POST',
        body: JSON.stringify(entry.payload)
      });
      syncedCount += 1;
      updated.push({
        ...entry,
        status: 'SYNCED',
        syncedAt: new Date().toISOString(),
        lastError: ''
      });
    } catch (err) {
      failedCount += 1;
      updated.push({
        ...entry,
        status: 'FAILED',
        lastError: err?.message || 'Sync error'
      });
    }
  }

  await saveOfflineQueue(updated);
  return { syncedCount, failedCount, queue: updated };
}
