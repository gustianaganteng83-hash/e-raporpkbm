import { getApps, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  ERaporDatabase,
  SafeUser,
  UserAccount,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { usernameToInternalEmail } from '../utils/crypto';
import { filterDatabaseForUser, normalizeAssignedClassIds } from '../utils/access';
import { DEFAULT_INSTITUTION_SETTINGS } from './seedData';

const SECONDARY_APP_NAME = 'erapor_account_creator';
const PASSWORD_DISABLED_CACHE_KEY = 'erapor_fb_pwd_disabled_v1';
const FB_CTX_KEY = 'erapor_fb_context_v1';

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

// Tracks serialized JSON per docId per collection so subsequent saves only write changed/added/deleted docs
const lastSyncedCache = new Map<string, Map<string, string>>();

function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v === undefined) continue;
    clean[k] = sanitizeForFirestore(v);
  }
  return clean as T;
}

function stripSecretsFromUser(u: Record<string, unknown>): SafeUser {
  const { passwordHash: _h, passwordSalt: _s, hashAlgo: _a, ...rest } = u;
  return rest as unknown as SafeUser;
}

function getSecondaryAuth() {
  const existing = getApps().find((a) => a.name === SECONDARY_APP_NAME);
  const secondaryApp = existing || initializeApp(firebaseConfig, SECONDARY_APP_NAME);
  return getAuth(secondaryApp);
}

export function isCachedPasswordLoginDisabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(PASSWORD_DISABLED_CACHE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setCachedPasswordLoginDisabled(disabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (disabled) {
      window.sessionStorage.setItem(PASSWORD_DISABLED_CACHE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(PASSWORD_DISABLED_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function saveFirestoreContext(academicYearId: string, semesterId: string): void {
  try {
    window.localStorage.setItem(FB_CTX_KEY, JSON.stringify({ academicYearId, semesterId }));
  } catch {
    // ignore storage errors
  }
}

export function readFirestoreContext(): { academicYearId?: string; semesterId?: string } {
  try {
    const raw = window.localStorage.getItem(FB_CTX_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function waitForAuthReady(): Promise<void> {
  if (typeof auth.authStateReady === 'function') {
    return auth.authStateReady();
  }
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, () => {
      unsub();
      resolve();
    });
  });
}

function isPasswordLoginDisabledErr(err: unknown): boolean {
  const code = String((err as any)?.code || '');
  const msg = String((err as any)?.message || '');
  return (
    code === 'auth/operation-not-allowed' ||
    msg.includes('PASSWORD_LOGIN_DISABLED') ||
    msg.includes('operation-not-allowed')
  );
}

function isInvalidOrMissingAccountErr(err: unknown): boolean {
  const code = String((err as any)?.code || '');
  return (
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/invalid-login-credentials'
  );
}

export type FirebaseSignInProbe =
  | { status: 'signed_in'; uid: string }
  | { status: 'disabled' }
  | { status: 'not_found_or_wrong' }
  | { status: 'error'; message: string };

export async function probeAndSignInFirebase(
  username: string,
  password: string
): Promise<FirebaseSignInProbe> {
  if (isCachedPasswordLoginDisabled()) {
    return { status: 'disabled' };
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, usernameToInternalEmail(username), password);
    setCachedPasswordLoginDisabled(false);
    return { status: 'signed_in', uid: cred.user.uid };
  } catch (err) {
    if (isPasswordLoginDisabledErr(err)) {
      setCachedPasswordLoginDisabled(true);
      return { status: 'disabled' };
    }
    if (isInvalidOrMissingAccountErr(err)) {
      return { status: 'not_found_or_wrong' };
    }
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Gagal menghubungi autentikasi cloud.',
    };
  }
}

export async function bootstrapAdminInFirebase(
  username: string,
  password: string,
  localOperator: SafeUser,
  existingDb?: ERaporDatabase
): Promise<{ ok: true; uid: string } | { ok: false; disabled?: boolean; reason: string }> {
  if (username.trim().toLowerCase() !== 'admin') {
    return { ok: false, reason: 'Hanya akun operator awal (admin) yang dapat melakukan inisialisasi cloud.' };
  }
  if (password.length < 6) {
    return { ok: false, reason: 'Password minimal 6 karakter untuk sinkronisasi Firebase Auth.' };
  }
  try {
    const cred = await createUserWithEmailAndPassword(
      auth,
      usernameToInternalEmail('admin'),
      password
    );
    const uid = cred.user.uid;
    const now = new Date().toISOString();

    const metaRef = doc(db, 'meta', 'bootstrap');
    const metaSnap = await getDoc(metaRef).catch(() => null);
    if (metaSnap?.exists()) {
      await signOut(auth).catch(() => {});
      return { ok: false, reason: 'Bootstrap cloud sudah pernah dilakukan oleh akun lain.' };
    }

    const batch = writeBatch(db);
    batch.set(metaRef, {
      operatorUid: uid,
      initializedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid), {
      id: uid,
      username: 'admin',
      fullName: localOperator.fullName || 'Operator PKBM AN-NUR',
      nip: localOperator.nip || '-',
      role: 'operator',
      isActive: true,
      phone: localOperator.phone || '',
      homeroomClassId: localOperator.homeroomClassId || '',
      createdAt: localOperator.createdAt || now,
      updatedAt: now,
    });
    await batch.commit();

    if (existingDb) {
      await pushFullDatabaseToFirestore(existingDb, uid);
    }
    return { ok: true, uid };
  } catch (err) {
    if (isPasswordLoginDisabledErr(err)) {
      setCachedPasswordLoginDisabled(true);
      return { ok: false, disabled: true, reason: 'Email/Password Firebase belum diaktifkan.' };
    }
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Gagal menginisialisasi akun operator cloud.',
    };
  }
}

export async function fetchActiveFirestoreUser(uid: string): Promise<SafeUser | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    if (!data.isActive) return null;
    return stripSecretsFromUser({ ...data, id: snap.id });
  } catch {
    return null;
  }
}

function updateCacheForCollection(colName: string, docs: Record<string, unknown>[]): void {
  const map = new Map<string, string>();
  for (const item of docs) {
    if (item && typeof item.id === 'string' && item.id) {
      map.set(item.id, JSON.stringify(item));
    }
  }
  lastSyncedCache.set(colName, map);
}

export async function loadDatabaseFromFirestore(uid: string): Promise<{
  user: SafeUser;
  database: ERaporDatabase;
}> {
  const userProfile = await fetchActiveFirestoreUser(uid);
  if (!userProfile) {
    throw new Error('Akun tidak ditemukan atau sudah dinonaktifkan oleh Operator.');
  }

  try {
    const settingsSnap = await getDoc(doc(db, 'institution_settings', 'default'));
    const institution_settings = settingsSnap.exists()
      ? { ...DEFAULT_INSTITUTION_SETTINGS, ...(settingsSnap.data() as any) }
      : DEFAULT_INSTITUTION_SETTINGS;

    const results = await Promise.all(
      FIRESTORE_COLLECTIONS.map(async (colName) => {
        const snap = await getDocs(query(collection(db, colName), limit(1000)));
        const items = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return colName === 'users'
            ? (stripSecretsFromUser({ ...data, id: d.id }) as unknown as Record<string, unknown>)
            : ({ ...data, id: d.id } as Record<string, unknown>);
        });
        updateCacheForCollection(colName, items);
        return [colName, items] as const;
      })
    );

    const database: Record<string, unknown> = { institution_settings };
    for (const [colName, items] of results) {
      database[colName] = items;
    }

    // Ensure basic academic years / semesters / Pramuka exist on a completely fresh Firestore project
    if (!Array.isArray(database.academic_years) || database.academic_years.length === 0) {
      database.academic_years = [
        { id: 'ay_2025_2026', label: '2025/2026', isActive: false },
        { id: 'ay_2026_2027', label: '2026/2027', isActive: true },
      ];
    }
    if (!Array.isArray(database.semesters) || database.semesters.length === 0) {
      database.semesters = [
        { id: 'sem_2026_ganjil', label: 'Ganjil', academicYearId: 'ay_2026_2027', reportDate: '2026-12-18', isActive: true },
        { id: 'sem_2026_genap', label: 'Genap', academicYearId: 'ay_2026_2027', reportDate: '2027-06-19', isActive: false },
      ];
    }
    if (!Array.isArray(database.users) || (database.users as any[]).length === 0) {
      database.users = [userProfile];
    }

    const scopedDb = filterDatabaseForUser(database, userProfile) as unknown as ERaporDatabase;
    // Update diff cache against the scoped records this user actually holds so saves NEVER delete unseen classes
    for (const colName of FIRESTORE_COLLECTIONS) {
      const scopedItems = (scopedDb as any)[colName];
      if (Array.isArray(scopedItems)) {
        updateCacheForCollection(colName, scopedItems as Record<string, unknown>[]);
      }
    }

    return {
      user: userProfile,
      database: scopedDb,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'load_database');
  }
}

export async function saveCollectionToFirestore<K extends keyof ERaporDatabase>(
  collectionName: K,
  data: ERaporDatabase[K]
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Sesi cloud berakhir. Silakan login kembali.');
  }

  try {
    if (collectionName === 'institution_settings') {
      const clean = sanitizeForFirestore(data as any);
      await setDoc(doc(db, 'institution_settings', 'default'), clean);
      return;
    }

    if (collectionName === 'users') {
      throw new Error('Gunakan menu Data Guru untuk mengubah akun pengguna.');
    }

    if (!Array.isArray(data)) return;
    const colKey = String(collectionName);
    const items = (data as unknown as Record<string, unknown>[]).map((item) =>
      sanitizeForFirestore(item)
    );

    const prevMap = lastSyncedCache.get(colKey) || new Map<string, string>();
    const nextMap = new Map<string, string>();
    const ops: Array<{ type: 'set' | 'delete'; id: string; value?: Record<string, unknown> }> = [];

    for (const item of items) {
      const id = String(item?.id || '');
      if (!id) continue;
      const serialized = JSON.stringify(item);
      nextMap.set(id, serialized);
      if (prevMap.get(id) !== serialized) {
        ops.push({ type: 'set', id, value: item });
      }
    }

    // activity_logs is append-only in firestore.rules (allow update, delete: if false)
    if (colKey !== 'activity_logs') {
      for (const oldId of prevMap.keys()) {
        if (!nextMap.has(oldId)) {
          ops.push({ type: 'delete', id: oldId });
        }
      }
    } else {
      // Also filter out any updates to already-existing activity_logs
      const createOnlyOps = ops.filter((o) => o.type === 'set' && !prevMap.has(o.id));
      ops.length = 0;
      ops.push(...createOnlyOps);
    }

    if (ops.length === 0) return;

    const chunkSize = 400;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + chunkSize)) {
        const ref = doc(db, colKey, op.id);
        if (op.type === 'delete') {
          batch.delete(ref);
        } else if (op.value) {
          batch.set(ref, op.value);
        }
      }
      await batch.commit();
    }

    lastSyncedCache.set(colKey, nextMap);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, String(collectionName));
  }
}

export async function firestoreUpsertUser(
  userInput: Partial<UserAccount> & {
    id: string;
    username: string;
    fullName: string;
    role: 'operator' | 'guru';
  },
  password?: string
): Promise<SafeUser[]> {
  if (!auth.currentUser) {
    throw new Error('Sesi cloud berakhir. Silakan login kembali.');
  }

  const cleanUsername = userInput.username.trim().toLowerCase();
  const now = new Date().toISOString();

  // Check duplicate username against current users list in Firestore
  const usersSnap = await getDocs(query(collection(db, 'users'), limit(500)));
  const existingUsers: Record<string, unknown>[] = usersSnap.docs.map((d) => ({
    ...(d.data() as Record<string, unknown>),
    id: d.id,
  }));
  const existingDoc = existingUsers.find((u) => u.id === userInput.id);
  const dup = existingUsers.find(
    (u) => String(u.username || '').toLowerCase() === cleanUsername && u.id !== userInput.id
  );
  if (dup) {
    throw new Error(`Username "${cleanUsername}" sudah digunakan.`);
  }

  if (!existingDoc) {
    if (!password || password.length < 6) {
      throw new Error('Password awal minimal 6 karakter.');
    }
    const secondaryAuth = getSecondaryAuth();
    let newUid = '';
    try {
      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        usernameToInternalEmail(cleanUsername),
        password
      );
      newUid = cred.user.uid;
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') {
        throw new Error(
          `Username "${cleanUsername}" sudah terdaftar di Firebase Authentication. Gunakan username lain atau hapus akun lama di Firebase Console.`
        );
      }
      if (isPasswordLoginDisabledErr(err)) {
        throw new Error(
          'Metode login Email/Password belum diaktifkan di Firebase Console.'
        );
      }
      throw new Error(err instanceof Error ? err.message : 'Gagal membuat akun di sistem cloud.');
    } finally {
      await signOut(secondaryAuth).catch(() => {});
    }

    const homeroomClassId = (userInput.homeroomClassId || '').trim();
    const assignedClassIds = normalizeAssignedClassIds(userInput.assignedClassIds, homeroomClassId);
    const profile: SafeUser = {
      id: newUid,
      username: cleanUsername,
      fullName: userInput.fullName.trim(),
      nip: (userInput.nip || '-').trim(),
      role: userInput.role === 'operator' ? 'operator' : 'guru',
      isActive: Boolean(userInput.isActive ?? true),
      phone: (userInput.phone || '').trim(),
      homeroomClassId,
      assignedClassIds,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'users', newUid), sanitizeForFirestore(profile));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${newUid}`);
    }
  } else {
    if (password && password.length > 0 && userInput.id !== auth.currentUser.uid) {
      throw new Error(
        'Pada mode Cloud Firestore, Operator tidak dapat menimpa password akun lain langsung dari browser. Kosongkan kolom password untuk memperbarui profil guru, atau minta guru mengganti password sendiri lewat Pengaturan Akun.'
      );
    }
    const homeroomClassId = (userInput.homeroomClassId || '').trim();
    const assignedClassIds = normalizeAssignedClassIds(
      Array.isArray(userInput.assignedClassIds)
        ? userInput.assignedClassIds
        : (existingDoc.assignedClassIds as string[] | undefined),
      homeroomClassId
    );
    const updatedProfile: SafeUser = {
      id: userInput.id,
      username: cleanUsername,
      fullName: userInput.fullName.trim(),
      nip: (userInput.nip || '-').trim(),
      role: userInput.role === 'operator' ? 'operator' : 'guru',
      isActive: Boolean(userInput.isActive ?? true),
      phone: (userInput.phone || '').trim(),
      homeroomClassId,
      assignedClassIds,
      createdAt: String(existingDoc.createdAt || now),
      updatedAt: now,
    };
    try {
      await setDoc(doc(db, 'users', userInput.id), sanitizeForFirestore(updatedProfile), {
        merge: true,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userInput.id}`);
    }
  }

  const freshSnap = await getDocs(query(collection(db, 'users'), limit(500)));
  const freshUsers = freshSnap.docs.map((d) =>
    stripSecretsFromUser({ ...(d.data() as Record<string, unknown>), id: d.id })
  );
  updateCacheForCollection('users', freshUsers as unknown as Record<string, unknown>[]);
  return freshUsers;
}

export async function firestoreDeleteUser(userId: string): Promise<SafeUser[]> {
  if (!auth.currentUser) {
    throw new Error('Sesi cloud berakhir. Silakan login kembali.');
  }
  if (userId === auth.currentUser.uid) {
    throw new Error('Tidak dapat menghapus akun yang sedang aktif.');
  }
  try {
    await deleteDoc(doc(db, 'users', userId));
    const freshSnap = await getDocs(query(collection(db, 'users'), limit(500)));
    const freshUsers = freshSnap.docs.map((d) =>
      stripSecretsFromUser({ ...(d.data() as Record<string, unknown>), id: d.id })
    );
    updateCacheForCollection('users', freshUsers as unknown as Record<string, unknown>[]);
    return freshUsers;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
  }
}

export async function firestoreChangeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email) {
    throw new Error('Sesi cloud tidak valid. Silakan login ulang.');
  }
  if (newPassword.length < 6) {
    throw new Error('Password baru minimal 6 karakter.');
  }
  try {
    const credential = EmailAuthProvider.credential(current.email, currentPassword);
    await reauthenticateWithCredential(current, credential);
    await updatePassword(current, newPassword);
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      throw new Error('Password lama tidak sesuai.');
    }
    throw new Error(err instanceof Error ? err.message : 'Gagal memperbarui password cloud.');
  }
}

export async function pushFullDatabaseToFirestore(
  database: ERaporDatabase,
  operatorUidOverride?: string
): Promise<{ synced: number; skippedLegacyUsers: string[] }> {
  const activeUid = operatorUidOverride || auth.currentUser?.uid;
  if (!activeUid) {
    throw new Error(
      'Sesi Firebase Auth belum aktif. Aktifkan Email/Password di Firebase Console lalu login ulang sebagai Operator.'
    );
  }

  let synced = 0;
  const skippedLegacyUsers: string[] = [];

  try {
    // 1. Institution settings
    const cleanSettings = sanitizeForFirestore({
      ...DEFAULT_INSTITUTION_SETTINGS,
      ...database.institution_settings,
      id: 'default',
    });
    await setDoc(doc(db, 'institution_settings', 'default'), cleanSettings);
    synced += 1;

    // 2. Push all non-user collections in chunks of 400
    for (const colName of FIRESTORE_COLLECTIONS) {
      if (colName === 'users') {
        // Track legacy non-admin accounts that must be re-registered once in Cloud Firestore mode
        for (const u of database.users || []) {
          if (u.username !== 'admin' && u.id !== activeUid) {
            skippedLegacyUsers.push(`${u.fullName} (${u.username})`);
          }
        }
        continue;
      }

      const items = database[colName];
      if (!Array.isArray(items) || items.length === 0) continue;

      const cleanItems = items
        .filter((it: any) => Boolean(it?.id))
        .map((it: any) => sanitizeForFirestore(it));

      const chunkSize = 400;
      for (let i = 0; i < cleanItems.length; i += chunkSize) {
        const batch = writeBatch(db);
        for (const item of cleanItems.slice(i, i + chunkSize)) {
          batch.set(doc(db, String(colName), String(item.id)), item);
          synced += 1;
        }
        await batch.commit();
      }
      updateCacheForCollection(String(colName), cleanItems as Record<string, unknown>[]);
    }

    return { synced, skippedLegacyUsers };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sync_database');
  }
}

export async function clearFirestoreCacheAndSignOut(): Promise<void> {
  lastSyncedCache.clear();
  await signOut(auth).catch(() => {});
}
