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

export async function ensureBootstrappedAndGetPublic(): Promise<PublicBootstrapInfo> {
  // Trigger lightweight Firestore connectivity check on boot
  void testConnection();

  const pub = await apiFetch<PublicBootstrapInfo>('/api/bootstrap/public');
  if (!pub.initialized) {
    const seed = await createSeedDatabase();
    await apiFetch('/api/bootstrap/init', {
      method: 'POST',
      body: JSON.stringify({ db: seed }),
    });
    return apiFetch<PublicBootstrapInfo>('/api/bootstrap/public');
  }
  return pub;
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
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' }, token);
  } catch {
    // ignore logout network errors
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
