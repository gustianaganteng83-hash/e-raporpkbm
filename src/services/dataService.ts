import {
  collection,
  getDocs,
  limit,
  query,
} from 'firebase/firestore';
import type {
  ERaporDatabase,
  SafeUser,
  SessionInfo,
  UserAccount,
} from '../types';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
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
} from './localDb';
import { filterDatabaseForUser } from '../utils/access';
import {
  bootstrapAdminInFirebase,
  clearFirestoreCacheAndSignOut,
  firestoreChangeOwnPassword,
  firestoreDeleteUser,
  firestoreUpsertUser,
  isCachedPasswordLoginDisabled,
  loadDatabaseFromFirestore,
  probeAndSignInFirebase,
  pushFullDatabaseToFirestore,
  readFirestoreContext,
  saveCollectionToFirestore,
  saveFirestoreContext,
  setCachedPasswordLoginDisabled,
  waitForAuthReady,
} from './firestoreSync';

export interface PublicBootstrapInfo {
  initialized: boolean;
  institutionName: string;
  city: string;
  leftLogoUrl: string;
  academic_years: { id: string; label: string; isActive: boolean }[];
  semesters: { id: string; label: 'Ganjil' | 'Genap'; academicYearId: string; isActive: boolean }[];
}

let detectedBackendMode: 'server' | 'local' | null = null;
let activeStorageMode: 'firestore' | 'server' | 'local' = 'server';

export function getDetectedBackendMode(): 'server' | 'local' {
  return detectedBackendMode || 'server';
}

export function getActiveStorageMode(): 'firestore' | 'server' | 'local' {
  return activeStorageMode;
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

  // Static deployment fallback (e.g. Vercel without Express backend)
  detectedBackendMode = 'local';
  return buildPublicInfoFromLocalDb();
}

// Legacy toggle helpers retained for backward compatibility with existing UI references
const FIREBASE_EMAIL_AUTH_KEY = 'erapor_firebase_email_auth_enabled';

export function isFirebaseEmailAuthEnabled(): boolean {
  try {
    return (
      !isCachedPasswordLoginDisabled() ||
      (typeof window !== 'undefined' && window.localStorage.getItem(FIREBASE_EMAIL_AUTH_KEY) === '1')
    );
  } catch {
    return false;
  }
}

export function setFirebaseEmailAuthEnabled(enabled: boolean): void {
  try {
    if (enabled) setCachedPasswordLoginDisabled(false);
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

function pickValidYearAndSemester(
  database: ERaporDatabase,
  preferredYearId?: string,
  preferredSemId?: string
) {
  const yearId =
    preferredYearId && database.academic_years.some((y) => y.id === preferredYearId)
      ? preferredYearId
      : database.academic_years.find((y) => y.isActive)?.id || database.academic_years[0]?.id || '';
  const semesterId =
    preferredSemId && database.semesters.some((s) => s.id === preferredSemId)
      ? preferredSemId
      : database.semesters.find((s) => s.isActive)?.id || database.semesters[0]?.id || '';
  return { yearId, semesterId };
}

export async function loginWithUsername(params: {
  username: string;
  password: string;
  academicYearId: string;
  semesterId: string;
}): Promise<{ session: SessionInfo; database: ERaporDatabase }> {
  const { username, password, academicYearId, semesterId } = params;

  // 1. Always attempt Cloud Firestore Auth FIRST (no per-device localStorage gate)
  //    so Guru accounts created by Operator work seamlessly on HP & any other computer.
  const fbProbe = await probeAndSignInFirebase(username, password);
  if (fbProbe.status === 'signed_in') {
    const loaded = await loadDatabaseFromFirestore(fbProbe.uid);
    const { yearId, semesterId: semId } = pickValidYearAndSemester(
      loaded.database,
      academicYearId,
      semesterId
    );
    saveFirestoreContext(yearId, semId);
    activeStorageMode = 'firestore';
    return {
      session: {
        user: loaded.user,
        academicYearId: yearId,
        semesterId: semId,
        storageMode: 'firestore',
      },
      database: loaded.database,
    };
  }

  // 2. Fallback to existing local IndexedDB (Vercel static) or Express server mode
  if (detectedBackendMode === 'local') {
    const res = await localLogin(params).catch((err) => {
      if (fbProbe.status === 'disabled') {
        throw err;
      }
      throw new Error(
        'Username atau password salah, atau akun belum tersedia di perangkat ini.'
      );
    });

    // One-time seamless migration: if Firebase Email/Password IS enabled and 'admin' verified locally,
    // automatically bootstrap Cloud Firestore with the operator's existing local data!
    if (
      fbProbe.status === 'not_found_or_wrong' &&
      res.user.username === 'admin' &&
      res.user.role === 'operator'
    ) {
      const boot = await bootstrapAdminInFirebase(username, password, res.user, res.database);
      if (boot.ok) {
        const loaded = await loadDatabaseFromFirestore(boot.uid);
        const { yearId, semesterId: semId } = pickValidYearAndSemester(
          loaded.database,
          academicYearId,
          semesterId
        );
        saveFirestoreContext(yearId, semId);
        activeStorageMode = 'firestore';
        return {
          session: {
            user: loaded.user,
            academicYearId: yearId,
            semesterId: semId,
            storageMode: 'firestore',
          },
          database: loaded.database,
        };
      }
    }

    activeStorageMode = 'local';
    return {
      session: {
        user: res.user,
        academicYearId: res.academicYearId,
        semesterId: res.semesterId,
        storageMode: 'local',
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

  const database = await apiFetch<ERaporDatabase>('/api/db', {}, authRes.token);

  // One-time bootstrap if Firebase Email/Password IS enabled and operator 'admin' verified on server
  if (
    fbProbe.status === 'not_found_or_wrong' &&
    authRes.user.username === 'admin' &&
    authRes.user.role === 'operator'
  ) {
    const boot = await bootstrapAdminInFirebase(username, password, authRes.user, database);
    if (boot.ok) {
      const loaded = await loadDatabaseFromFirestore(boot.uid);
      const { yearId, semesterId: semId } = pickValidYearAndSemester(
        loaded.database,
        authRes.academicYearId || academicYearId,
        authRes.semesterId || semesterId
      );
      saveFirestoreContext(yearId, semId);
      activeStorageMode = 'firestore';
      return {
        session: {
          user: loaded.user,
          academicYearId: yearId,
          semesterId: semId,
          token: authRes.token,
          storageMode: 'firestore',
        },
        database: loaded.database,
      };
    }
  }

  activeStorageMode = 'server';
  return {
    session: {
      user: authRes.user,
      academicYearId: authRes.academicYearId || academicYearId,
      semesterId: authRes.semesterId || semesterId,
      token: authRes.token,
      storageMode: 'server',
    },
    database,
  };
}

export async function restoreSessionFromServer(): Promise<{
  session: SessionInfo;
  database: ERaporDatabase;
} | null> {
  // 1. Restore active Cloud Firestore session if present (works across reloads & new tabs on HP/Laptop)
  try {
    await waitForAuthReady();
    if (auth.currentUser) {
      const loaded = await loadDatabaseFromFirestore(auth.currentUser.uid);
      const ctx = readFirestoreContext();
      const { yearId, semesterId } = pickValidYearAndSemester(
        loaded.database,
        ctx.academicYearId,
        ctx.semesterId
      );
      activeStorageMode = 'firestore';
      return {
        session: {
          user: loaded.user,
          academicYearId: yearId,
          semesterId,
          storageMode: 'firestore',
        },
        database: loaded.database,
      };
    }
  } catch {
    // If Firebase user was revoked/deleted, sign out cleanly and continue to local/server check
    await clearFirestoreCacheAndSignOut();
  }

  // 2. Static deployment local IndexedDB session fallback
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
      const { yearId, semesterId } = pickValidYearAndSemester(
        localDb,
        sess.academicYearId,
        sess.semesterId
      );
      activeStorageMode = 'local';
      return {
        session: {
          user: safeUser,
          academicYearId: yearId,
          semesterId,
          storageMode: 'local',
        },
        database: filterDatabaseForUser(localDb, safeUser) as ERaporDatabase,
      };
    } catch {
      return null;
    }
  }

  // 3. Express server HttpOnly cookie session
  try {
    const me = await apiFetch<{
      authenticated: boolean;
      user?: SafeUser;
      academicYearId?: string;
      semesterId?: string;
    }>('/api/auth/me');
    if (!me.authenticated || !me.user) return null;
    const database = await apiFetch<ERaporDatabase>('/api/db');
    const { yearId, semesterId } = pickValidYearAndSemester(
      database,
      me.academicYearId,
      me.semesterId
    );
    activeStorageMode = 'server';
    return {
      session: {
        user: me.user,
        academicYearId: yearId,
        semesterId,
        storageMode: 'server',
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
  await clearFirestoreCacheAndSignOut();
  activeStorageMode = detectedBackendMode || 'server';
}

export async function saveCollectionToBackend<K extends keyof ERaporDatabase>(
  collectionName: K,
  data: ERaporDatabase[K],
  token?: string
): Promise<void> {
  if (activeStorageMode === 'firestore') {
    await saveCollectionToFirestore(collectionName, data);
    return;
  }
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
  if (activeStorageMode === 'firestore') {
    return firestoreUpsertUser(user, password);
  }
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
  if (activeStorageMode === 'firestore') {
    return firestoreDeleteUser(userId);
  }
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
  if (activeStorageMode === 'firestore') {
    if (params.userId && auth.currentUser && params.userId !== auth.currentUser.uid) {
      throw new Error(
        'Pada mode Cloud Firestore, setiap pengguna mengganti password akunnya sendiri melalui menu Pengaturan Akun.'
      );
    }
    await firestoreChangeOwnPassword(params.currentPassword || '', params.newPassword);
    return;
  }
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
  if (activeStorageMode === 'firestore') {
    if (!backup || !backup.institution_settings) {
      throw new Error('File backup tidak valid.');
    }
    const currentUid = auth.currentUser?.uid;
    if (!currentUid) throw new Error('Sesi cloud berakhir.');
    await pushFullDatabaseToFirestore(backup as ERaporDatabase, currentUid);
    const loaded = await loadDatabaseFromFirestore(currentUid);
    return loaded.database;
  }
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

export async function syncDatabaseToFirestore(
  database: ERaporDatabase
): Promise<{ synced: number; skippedLegacyUsers: string[] }> {
  return pushFullDatabaseToFirestore(database);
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
