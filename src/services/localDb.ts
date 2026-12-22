import type { ERaporDatabase, SafeUser, UserAccount } from '../types';
import { hashPassword, verifyPassword } from '../utils/crypto';
import {
  filterDatabaseForUser,
  normalizeAssignedClassIds,
  validateAndMergeScopedWrite,
} from '../utils/access';
import { createSeedDatabase } from './seedData';

const IDB_NAME = 'erapor_pkbm_annur_db';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';
const DB_KEY = 'database_v1';
const LOCAL_SESSION_KEY = 'erapor_local_session_v1';

export interface StoredLocalSession {
  userId: string;
  academicYearId: string;
  semesterId: string;
  createdAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

let cachedDbPromise: Promise<IDBDatabase> | null = null;
// Serializes all IndexedDB read-modify-write operations so concurrent saves cannot clobber each other
let writeChain: Promise<unknown> = Promise.resolve();

function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function openIdb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Browser tidak mendukung IndexedDB untuk penyimpanan data lokal.'));
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const idb = req.result;
      idb.onclose = () => {
        cachedDbPromise = null;
      };
      idb.onversionchange = () => {
        idb.close();
        cachedDbPromise = null;
      };
      resolve(idb);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('Gagal membuka IndexedDB.'));
    };
    req.onblocked = () => {
      cachedDbPromise = null;
      reject(new Error('Penyimpanan lokal sedang digunakan tab lain. Tutup tab ganda lalu coba lagi.'));
    };
  });
  cachedDbPromise = promise;
  return promise;
}

async function idbGet<T>(key: string): Promise<{ found: boolean; value: T | null }> {
  const idb = await openIdb();
  return new Promise<{ found: boolean; value: T | null }>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(key);
    req.onsuccess = () => {
      if (req.result === undefined) {
        resolve({ found: false, value: null });
      } else {
        resolve({ found: true, value: req.result as T });
      }
    };
    req.onerror = () => reject(req.error || new Error('Gagal membaca data dari penyimpanan browser (IndexedDB).'));
    tx.onerror = () => reject(tx.error || new Error('Transaksi baca IndexedDB gagal.'));
    tx.onabort = () => reject(tx.error || new Error('Transaksi baca IndexedDB dibatalkan.'));
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const idb = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put(value, key);
    // Wait for transaction commit (not just request success) so data survives immediate navigation/reload
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Gagal menyimpan data ke IndexedDB.'));
    tx.onabort = () => reject(tx.error || new Error('Penyimpanan ke IndexedDB dibatalkan (ruang penyimpanan penuh?).'));
  });
}

export function stripUserSecrets(db: ERaporDatabase): ERaporDatabase {
  const safeUsers = (db.users || []).map(({ passwordHash: _h, passwordSalt: _s, ...rest }) => rest);
  return { ...db, users: safeUsers as UserAccount[] };
}

async function readOrSeedLocalDbUnlocked(): Promise<ERaporDatabase> {
  const res = await idbGet<ERaporDatabase>(DB_KEY);
  if (res.found && res.value) {
    const existing = res.value;
    if (Array.isArray(existing.users) && existing.users.length > 0 && existing.institution_settings) {
      return existing;
    }
    throw new Error(
      'Data penyimpanan lokal terdeteksi tidak lengkap. Untuk mencegah kehilangan data, aplikasi tidak menimpa data lama. Silakan pulihkan dari file Backup JSON atau bersihkan data situs jika diperlukan.'
    );
  }
  const seeded = await createSeedDatabase();
  await idbSet(DB_KEY, seeded);
  return seeded;
}

export async function readOrSeedLocalDb(): Promise<ERaporDatabase> {
  return withWriteLock(() => readOrSeedLocalDbUnlocked());
}

export async function writeLocalDb(db: ERaporDatabase): Promise<void> {
  return withWriteLock(() => idbSet(DB_KEY, db));
}

export function readLocalSession(): StoredLocalSession | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLocalSession;
    if (!parsed?.userId || !parsed.createdAt) return null;
    if (Date.now() - parsed.createdAt > SESSION_TTL_MS) {
      window.localStorage.removeItem(LOCAL_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeLocalSession(session: StoredLocalSession): void {
  try {
    window.localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

export function clearLocalSession(): void {
  try {
    window.localStorage.removeItem(LOCAL_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function localLogin(params: {
  username: string;
  password: string;
  academicYearId: string;
  semesterId: string;
}): Promise<{ user: SafeUser; academicYearId: string; semesterId: string; database: ERaporDatabase }> {
  const db = await readOrSeedLocalDb();
  const cleanUsername = params.username.trim().toLowerCase();
  const user = db.users.find((u) => String(u.username).toLowerCase() === cleanUsername);
  if (!user || !user.isActive) {
    throw new Error('Username atau password salah, atau akun tidak aktif.');
  }
  const ok =
    user.passwordSalt && user.passwordHash
      ? await verifyPassword(params.password, user.passwordSalt, user.passwordHash)
      : false;
  if (!ok) {
    throw new Error('Username atau password salah.');
  }
  const activeYearId =
    params.academicYearId && db.academic_years.some((y) => y.id === params.academicYearId)
      ? params.academicYearId
      : db.academic_years.find((y) => y.isActive)?.id || db.academic_years[0]?.id || '';
  const activeSemId =
    params.semesterId && db.semesters.some((s) => s.id === params.semesterId)
      ? params.semesterId
      : db.semesters.find((s) => s.isActive)?.id || db.semesters[0]?.id || '';

  writeLocalSession({
    userId: user.id,
    academicYearId: activeYearId,
    semesterId: activeSemId,
    createdAt: Date.now(),
  });

  const { passwordHash: _h, passwordSalt: _s, ...safeUser } = user;
  return {
    user: safeUser,
    academicYearId: activeYearId,
    semesterId: activeSemId,
    database: filterDatabaseForUser(db, safeUser) as ERaporDatabase,
  };
}

export async function localSaveCollection<K extends keyof ERaporDatabase>(
  collectionName: K,
  data: ERaporDatabase[K]
): Promise<void> {
  return withWriteLock(async () => {
    const sess = readLocalSession();
    if (!sess) throw new Error('Silakan login terlebih dahulu.');
    const db = await readOrSeedLocalDbUnlocked();
    const user = db.users.find((u) => u.id === sess.userId);
    if (!user || !user.isActive) {
      clearLocalSession();
      throw new Error('Sesi berakhir atau akun tidak aktif.');
    }
    const operatorOnly = new Set([
      'classes',
      'subjects',
      'teacher_assignments',
      'academic_years',
      'semesters',
      'extracurricular',
      'institution_settings',
    ]);
    if (operatorOnly.has(String(collectionName)) && user.role !== 'operator') {
      throw new Error('Hanya Operator yang memiliki izin mengubah pengaturan ini.');
    }
    const checked = validateAndMergeScopedWrite(db, user, String(collectionName), data);
    if (!checked.ok) {
      throw new Error(checked.error);
    }
    const nextDb = {
      ...db,
      [collectionName]: checked.value,
    };
    await idbSet(DB_KEY, nextDb);
  });
}

export async function localUpsertUser(
  userInput: Partial<UserAccount> & {
    id: string;
    username: string;
    fullName: string;
    role: 'operator' | 'guru';
  },
  password?: string
): Promise<SafeUser[]> {
  return withWriteLock(async () => {
    const sess = readLocalSession();
    if (!sess) throw new Error('Silakan login terlebih dahulu.');
    const db = await readOrSeedLocalDbUnlocked();
    const actor = db.users.find((u) => u.id === sess.userId);
    if (!actor || !actor.isActive || actor.role !== 'operator') {
      throw new Error('Hanya Operator yang dapat mengelola akun pengguna.');
    }
    const cleanUsername = userInput.username.trim().toLowerCase();
    const dup = db.users.find(
      (u) => String(u.username).toLowerCase() === cleanUsername && u.id !== userInput.id
    );
    if (dup) {
      throw new Error(`Username "${cleanUsername}" sudah digunakan.`);
    }
    const now = new Date().toISOString();
    const idx = db.users.findIndex((u) => u.id === userInput.id);
    const nextUsers = [...db.users];
    if (idx === -1) {
      if (!password || password.length < 6) {
        throw new Error('Password awal minimal 6 karakter.');
      }
      const hashed = await hashPassword(password);
      const homeroomClassId = (userInput.homeroomClassId || '').trim();
      const assignedClassIds = normalizeAssignedClassIds(userInput.assignedClassIds, homeroomClassId);
      nextUsers.push({
        id: userInput.id,
        username: cleanUsername,
        fullName: userInput.fullName.trim(),
        nip: (userInput.nip || '-').trim(),
        role: userInput.role === 'operator' ? 'operator' : 'guru',
        isActive: Boolean(userInput.isActive ?? true),
        phone: (userInput.phone || '').trim(),
        homeroomClassId,
        assignedClassIds,
        passwordHash: hashed.hash,
        passwordSalt: hashed.salt,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const existing = nextUsers[idx];
      let passwordHash = existing.passwordHash;
      let passwordSalt = existing.passwordSalt;
      if (password && password.length > 0) {
        if (password.length < 6) {
          throw new Error('Password baru minimal 6 karakter.');
        }
        const hashed = await hashPassword(password);
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
      }
      const homeroomClassId = (userInput.homeroomClassId || '').trim();
      const assignedClassIds = normalizeAssignedClassIds(
        Array.isArray(userInput.assignedClassIds) ? userInput.assignedClassIds : existing.assignedClassIds,
        homeroomClassId
      );
      nextUsers[idx] = {
        ...existing,
        username: cleanUsername,
        fullName: userInput.fullName.trim(),
        nip: (userInput.nip || '-').trim(),
        role: userInput.role === 'operator' ? 'operator' : 'guru',
        isActive: Boolean(userInput.isActive ?? true),
        phone: (userInput.phone || '').trim(),
        homeroomClassId,
        assignedClassIds,
        passwordHash,
        passwordSalt,
        updatedAt: now,
      };
    }
    const nextDb = { ...db, users: nextUsers };
    await idbSet(DB_KEY, nextDb);
    return stripUserSecrets(nextDb).users as SafeUser[];
  });
}

export async function localDeleteUser(userId: string): Promise<SafeUser[]> {
  return withWriteLock(async () => {
    const sess = readLocalSession();
    if (!sess) throw new Error('Silakan login terlebih dahulu.');
    if (sess.userId === userId) {
      throw new Error('Tidak dapat menghapus akun yang sedang aktif.');
    }
    const db = await readOrSeedLocalDbUnlocked();
    const actor = db.users.find((u) => u.id === sess.userId);
    if (!actor || !actor.isActive || actor.role !== 'operator') {
      throw new Error('Hanya Operator yang dapat menghapus akun.');
    }
    const nextDb = { ...db, users: db.users.filter((u) => u.id !== userId) };
    await idbSet(DB_KEY, nextDb);
    return stripUserSecrets(nextDb).users as SafeUser[];
  });
}

export async function localChangePassword(params: {
  currentPassword?: string;
  newPassword: string;
  userId?: string;
}): Promise<void> {
  return withWriteLock(async () => {
    const sess = readLocalSession();
    if (!sess) throw new Error('Silakan login terlebih dahulu.');
    const db = await readOrSeedLocalDbUnlocked();
    const actor = db.users.find((u) => u.id === sess.userId);
    if (!actor || !actor.isActive) throw new Error('Sesi tidak valid.');
    const targetId = params.userId || sess.userId;
    if (targetId !== sess.userId && actor.role !== 'operator') {
      throw new Error('Tidak memiliki hak akses mengubah password pengguna lain.');
    }
    if (params.newPassword.length < 6) {
      throw new Error('Password baru minimal 6 karakter.');
    }
    const idx = db.users.findIndex((u) => u.id === targetId);
    if (idx === -1) throw new Error('Pengguna tidak ditemukan.');
    if (targetId === sess.userId) {
      const u = db.users[idx];
      const ok =
        u.passwordSalt && u.passwordHash
          ? await verifyPassword(params.currentPassword || '', u.passwordSalt, u.passwordHash)
          : false;
      if (!ok) throw new Error('Password lama tidak sesuai.');
    }
    const hashed = await hashPassword(params.newPassword);
    const nextUsers = [...db.users];
    nextUsers[idx] = {
      ...nextUsers[idx],
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      updatedAt: new Date().toISOString(),
    };
    await idbSet(DB_KEY, { ...db, users: nextUsers });
  });
}

export async function localRestoreBackup(backup: Partial<ERaporDatabase>): Promise<ERaporDatabase> {
  return withWriteLock(async () => {
    const sess = readLocalSession();
    if (!sess) throw new Error('Silakan login terlebih dahulu.');
    const current = await readOrSeedLocalDbUnlocked();
    const actor = current.users.find((u) => u.id === sess.userId);
    if (!actor || !actor.isActive || actor.role !== 'operator') {
      throw new Error('Hanya Operator yang dapat memulihkan backup data.');
    }
    if (!backup || !backup.institution_settings) {
      throw new Error('File backup tidak valid.');
    }
    const mergedUsers: UserAccount[] = Array.isArray(backup.users)
      ? await Promise.all(
          backup.users.map(async (u) => {
            const old = current.users.find((cu) => cu.id === u.id || cu.username === u.username);
            if (old) {
              return {
                ...u,
                passwordHash: u.passwordHash || old.passwordHash,
                passwordSalt: u.passwordSalt || old.passwordSalt,
              };
            }
            const hashed = await hashPassword('guru123');
            return { ...u, passwordHash: hashed.hash, passwordSalt: hashed.salt };
          })
        )
      : current.users;

    const merged: ERaporDatabase = {
      ...current,
      ...backup,
      users: mergedUsers,
    };
    await idbSet(DB_KEY, merged);
    return stripUserSecrets(merged);
  });
}
