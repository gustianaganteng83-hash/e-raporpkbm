import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  writeBatch,
} from 'firebase/firestore';
import { signInWithEmailAndPassword } from 'firebase/auth';
import type {
  ERaporDatabase,
  SafeUser,
  SessionInfo,
  UserAccount,
} from '../types';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { usernameToInternalEmail } from '../utils/crypto';
import { createSeedDatabase } from './seedData';
import {
  clearLocalSession,
  localChangePassword,
  localDeleteUser,
  localLogin,
  localRestoreBackup,
  localSaveCollection,
  localUpsertUser,
  readLocalSession,
  readOrSeedLocalDb,
  stripUserSecrets,
} from './localDb';

export interface PublicBootstrapInfo {
  initialized: boolean;
  institutionName: string;
  city: string;
  leftLogoUrl: string;
  academic_years: { id: string; label: string; isActive: boolean }[];
  semesters: { id: string; label: 'Ganjil' | 'Genap'; academicYearId: string; isActive: boolean }[];
}

const FIRESTORE_COLLECTIONS: (keyof Omit<ERaporDatabase, 'institution_settings'>)[] = [
  'users',
  'students',
  'classes',
  'subjects',
  'teacher_assignments',
  'academic_years',
  'semesters',
  'assessment_weights',
  'summative_assessments',
  'summative_scores',
  'sas_scores',
  'grade_submissions',
  'attendance',
  'teacher_notes',
  'achievements',
  'cocurricular',
  'extracurricular',
  'extracurricular_members',
  'report_cards',
  'activity_logs',
];

let detectedBackendMode: 'server' | 'local' | null = null;

export function getDetectedBackendMode(): 'server' | 'local' {
  return detectedBackendMode || 'server';
}

async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Permintaan gagal (${res.status}).`);
  }
  return json as T;
}

type ProbeResult =
  | { kind: 'server'; info: PublicBootstrapInfo }
  | { kind: 'static' }
  | { kind: 'error'; message: string };

async function probeServerBootstrapOnce(): Promise<ProbeResult> {
  try {
    const res = await fetch('/api/bootstrap/public', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Static hosts (e.g., Vercel without Express) return 404/405 or serve index.html for /api/*
    if (res.status === 404 || res.status === 405 || contentType.includes('text/html')) {
      return { kind: 'static' };
    }
    if (!res.ok) {
      return { kind: 'error', message: `Server database sedang bermasalah (HTTP ${res.status}).` };
    }
    if (!contentType.includes('application/json')) {
      return { kind: 'static' };
    }
    const json = await res.json();
    if (typeof json?.initialized !== 'boolean') {
      return { kind: 'error', message: 'Respon server database tidak valid.' };
    }
    return { kind: 'server', info: json as PublicBootstrapInfo };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'Gagal menghubungi server database.',
    };
  }
}

async function probeServerBootstrap(): Promise<ProbeResult> {
  const first = await probeServerBootstrapOnce();
  if (first.kind !== 'error') return first;
  // Retry once after brief pause so cold starts / restarts do not break or flip storage modes
  await new Promise((r) => setTimeout(r, 600));
  return probeServerBootstrapOnce();
}

async function buildPublicInfoFromLocalDb(): Promise<PublicBootstrapInfo> {
  const localDb = await readOrSeedLocalDb();
  return {
    initialized: true,
    institutionName: localDb.institution_settings?.institutionName || 'PKBM AN-NUR',
    city: localDb.institution_settings?.city || 'Kota Tasikmalaya',
    leftLogoUrl: localDb.institution_settings?.leftLogoUrl || '',
    academic_years: localDb.academic_years || [],
    semesters: localDb.semesters || [],
  };
}

export async function ensureBootstrappedAndGetPublic(): Promise<PublicBootstrapInfo> {
  // Trigger lightweight Firestore connectivity check on boot
  void testConnection();

  const probe = await probeServerBootstrap();
  if (probe.kind === 'server') {
    detectedBackendMode = 'server';
    if (!probe.info.initialized) {
      const seed = await createSeedDatabase();
      await apiFetch('/api/bootstrap/init', {
        method: 'POST',
        body: JSON.stringify({ db: seed }),
      });
      return apiFetch<PublicBootstrapInfo>('/api/bootstrap/public');
    }
    return probe.info;
  }

  if (probe.kind === 'error') {
    // Do NOT silently fall back to an empty IndexedDB on transient server/network failure
    throw new Error(`${probe.message} Silakan coba muat ulang halaman.`);
  }

  // Static deployment fallback (e.g. Vercel without Express backend): use IndexedDB instead of 404 crash
  detectedBackendMode = 'local';
  return buildPublicInfoFromLocalDb();
}

const FIREBASE_EMAIL_AUTH_KEY = 'erapor_firebase_email_auth_enabled';

export function isFirebaseEmailAuthEnabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(FIREBASE_EMAIL_AUTH_KEY) === '1';
  } catch {
    return false;
  }
}

export function setFirebaseEmailAuthEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      if (enabled) {
        window.localStorage.setItem(FIREBASE_EMAIL_AUTH_KEY, '1');
      } else {
        window.localStorage.removeItem(FIREBASE_EMAIL_AUTH_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export async function loginWithUsername(params: {
  username: string;
  password: string;
  academicYearId: string;
  semesterId: string;
}): Promise<{ session: SessionInfo; database: ERaporDatabase }> {
  const { username, password, academicYearId, semesterId } = params;

  if (detectedBackendMode === 'local') {
    const res = await localLogin(params);
    let storageMode: 'firestore' | 'local' = 'local';
    if (isFirebaseEmailAuthEnabled()) {
      try {
        await signInWithEmailAndPassword(auth, usernameToInternalEmail(username), password);
        storageMode = 'firestore';
      } catch {
        storageMode = 'local';
      }
    }
    return {
      session: {
        user: res.user,
        academicYearId: res.academicYearId,
        semesterId: res.semesterId,
        storageMode,
      },
      database: res.database,
    };
  }

  // Authenticate against backend scrypt auth service
  const authRes = await apiFetch<{
    token: string;
    user: SafeUser;
    academicYearId?: string;
    semesterId?: string;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password, academicYearId, semesterId }),
  });

  // Only attempt Firebase Auth Email/Password sign-in once explicitly opted in after enabling in Firebase Console
  let storageMode: 'firestore' | 'server' = 'server';
  if (isFirebaseEmailAuthEnabled()) {
    try {
      const internalEmail = usernameToInternalEmail(username);
      await signInWithEmailAndPassword(auth, internalEmail, password);
      storageMode = 'firestore';
    } catch {
      storageMode = 'server';
    }
  }

  const database = await apiFetch<ERaporDatabase>('/api/db', {}, authRes.token);

  return {
    session: {
      user: authRes.user,
      academicYearId: authRes.academicYearId || academicYearId,
      semesterId: authRes.semesterId || semesterId,
      token: authRes.token,
      storageMode,
    },
    database,
  };
}

export async function restoreSessionFromServer(): Promise<{
  session: SessionInfo;
  database: ERaporDatabase;
} | null> {
  if (detectedBackendMode === 'local') {
    try {
      const sess = readLocalSession();
      if (!sess) return null;
      const localDb = await readOrSeedLocalDb();
      const user = localDb.users.find((u) => u.id === sess.userId);
      if (!user || !user.isActive) {
        clearLocalSession();
        return null;
      }
      const { passwordHash: _h, passwordSalt: _s, ...safeUser } = user;
      const fallbackYearId =
        localDb.academic_years.find((y) => y.isActive)?.id || localDb.academic_years[0]?.id || '';
      const fallbackSemId =
        localDb.semesters.find((s) => s.isActive)?.id || localDb.semesters[0]?.id || '';
      return {
        session: {
          user: safeUser,
          academicYearId:
            sess.academicYearId && localDb.academic_years.some((y) => y.id === sess.academicYearId)
              ? sess.academicYearId
              : fallbackYearId,
          semesterId:
            sess.semesterId && localDb.semesters.some((s) => s.id === sess.semesterId)
              ? sess.semesterId
              : fallbackSemId,
          storageMode: auth.currentUser ? 'firestore' : 'local',
        },
        database: stripUserSecrets(localDb),
      };
    } catch {
      return null;
    }
  }

  try {
    const me = await apiFetch<{
      authenticated: boolean;
      user?: SafeUser;
      academicYearId?: string;
      semesterId?: string;
    }>('/api/auth/me');
    if (!me.authenticated || !me.user) return null;
    const database = await apiFetch<ERaporDatabase>('/api/db');
    const fallbackYearId =
      database.academic_years.find((y) => y.isActive)?.id ||
      database.academic_years[0]?.id ||
      '';
    const fallbackSemId =
      database.semesters.find((s) => s.isActive)?.id ||
      database.semesters[0]?.id ||
      '';
    return {
      session: {
        user: me.user,
        academicYearId: me.academicYearId || fallbackYearId,
        semesterId: me.semesterId || fallbackSemId,
        storageMode: auth.currentUser ? 'firestore' : 'server',
      },
      database,
    };
  } catch {
    return null;
  }
}

export async function logoutSession(token?: string): Promise<void> {
  if (detectedBackendMode === 'local') {
    clearLocalSession();
  } else {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }, token);
    } catch {
      // ignore logout network errors
    }
  }
  try {
    await auth.signOut();
  } catch {
    // ignore
  }
}

export async function saveCollectionToBackend<K extends keyof ERaporDatabase>(
  collectionName: K,
  data: ERaporDatabase[K],
  token?: string
): Promise<void> {
  if (detectedBackendMode === 'local') {
    await localSaveCollection(collectionName, data);
    return;
  }
  await apiFetch(
    `/api/db/${String(collectionName)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ data }),
    },
    token
  );
}

export async function upsertUserAccount(
  user: Partial<UserAccount> & { id: string; username: string; fullName: string; role: 'operator' | 'guru' },
  password: string | undefined,
  token?: string
): Promise<SafeUser[]> {
  if (detectedBackendMode === 'local') {
    return localUpsertUser(user, password);
  }
  const res = await apiFetch<{ ok: boolean; users: SafeUser[] }>(
    '/api/users',
    {
      method: 'POST',
      body: JSON.stringify({ user, password }),
    },
    token
  );
  return res.users;
}

export async function deleteUserAccount(userId: string, token?: string): Promise<SafeUser[]> {
  if (detectedBackendMode === 'local') {
    return localDeleteUser(userId);
  }
  const res = await apiFetch<{ ok: boolean; users: SafeUser[] }>(
    `/api/users/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
    token
  );
  return res.users;
}

export async function changePassword(
  params: { currentPassword?: string; newPassword: string; userId?: string },
  token?: string
): Promise<void> {
  if (detectedBackendMode === 'local') {
    await localChangePassword(params);
    return;
  }
  await apiFetch(
    '/api/auth/change-password',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    token
  );
}

export async function restoreBackupToBackend(
  backup: Partial<ERaporDatabase>,
  token?: string
): Promise<ERaporDatabase> {
  if (detectedBackendMode === 'local') {
    return localRestoreBackup(backup);
  }
  const res = await apiFetch<{ ok: boolean; db: ERaporDatabase }>(
    '/api/db/restore',
    {
      method: 'POST',
      body: JSON.stringify({ backup }),
    },
    token
  );
  return res.db;
}

// Explicit sync helper to push entire dataset to Cloud Firestore once Firebase Auth Email/Password is active
export async function syncDatabaseToFirestore(database: ERaporDatabase): Promise<{ synced: number }> {
  if (!auth.currentUser) {
    throw new Error(
      'Sesi Firebase Auth belum aktif. Aktifkan metode login Email/Password di Firebase Console terlebih dahulu lalu login ulang.'
    );
  }
  let synced = 0;
  try {
    const settingsBatch = writeBatch(db);
    settingsBatch.set(doc(db, 'institution_settings', 'default'), database.institution_settings);
    await settingsBatch.commit();
    synced += 1;

    for (const colName of FIRESTORE_COLLECTIONS) {
      const items = database[colName];
      if (!Array.isArray(items) || items.length === 0) continue;
      const chunkSize = 400;
      for (let i = 0; i < items.length; i += chunkSize) {
        const batch = writeBatch(db);
        const slice = items.slice(i, i + chunkSize);
        for (const item of slice as any[]) {
          if (!item?.id) continue;
          const clean = { ...item };
          delete clean.passwordHash;
          delete clean.passwordSalt;
          batch.set(doc(db, String(colName), String(item.id)), clean);
          synced += 1;
        }
        await batch.commit();
      }
    }
    return { synced };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sync_database');
  }
}

export async function checkFirestoreSnapshotCounts(): Promise<Record<string, number>> {
  if (!auth.currentUser) {
    throw new Error('Sesi Firebase Auth belum aktif.');
  }
  const counts: Record<string, number> = {};
  for (const colName of ['students', 'classes', 'subjects', 'summative_assessments']) {
    try {
      const snap = await getDocs(query(collection(db, colName), limit(200)));
      counts[colName] = snap.size;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colName);
    }
  }
  return counts;
}
