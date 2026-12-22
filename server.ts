import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  ACCESS_DENIED_MESSAGE,
  filterDatabaseForUser,
  normalizeAssignedClassIds,
  validateAndMergeScopedWrite,
} from './src/utils/access.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'erapor-db.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'erapor-sessions.json');
const SESSION_COOKIE = 'erapor_session';

interface SessionEntry {
  userId: string;
  username: string;
  role: 'operator' | 'guru';
  fullName: string;
  academicYearId?: string;
  semesterId?: string;
  createdAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function loadSessionsFromDisk(): Map<string, SessionEntry> {
  const map = new Map<string, SessionEntry>();
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return map;
    const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'));
    if (raw && typeof raw === 'object') {
      const now = Date.now();
      for (const [token, entry] of Object.entries(raw)) {
        const s = entry as SessionEntry;
        if (s && s.userId && now - s.createdAt <= SESSION_TTL_MS) {
          map.set(token, s);
        }
      }
    }
  } catch {
    // ignore corrupt session file
  }
  return map;
}

const sessions = loadSessionsFromDisk();

function persistSessions(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj: Record<string, SessionEntry> = {};
    for (const [token, entry] of sessions.entries()) {
      obj[token] = entry;
    }
    const tmpFile = `${SESSIONS_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(obj, null, 2), 'utf-8');
    fs.renameSync(tmpFile, SESSIONS_FILE);
  } catch {
    // ignore write failure
  }
}

function revokeSessionsForUser(userId: string): void {
  let changed = false;
  for (const [token, entry] of sessions.entries()) {
    if (entry.userId === userId) {
      sessions.delete(token);
      changed = true;
    }
  }
  if (changed) persistSessions();
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function scryptHashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32);
  return { salt: salt.toString('hex'), hash: derived.toString('hex') };
}

function scryptVerifyPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 32);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function readDbFile(): Record<string, any> | null {
  try {
    if (!fs.existsSync(DB_FILE)) return null;
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeDbFile(data: Record<string, any>): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

function extractSessionToken(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE] || null;
}

function getAuthenticatedSession(req: express.Request): (SessionEntry & { token: string }) | null {
  const token = extractSessionToken(req);
  if (!token) return null;
  const entry = sessions.get(token);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    persistSessions();
    return null;
  }
  // Always verify account still exists and is active in DB
  const db = readDbFile();
  const user = db?.users?.find((u: any) => u.id === entry.userId);
  if (!user || !user.isActive) {
    sessions.delete(token);
    persistSessions();
    return null;
  }
  return {
    ...entry,
    role: user.role,
    fullName: user.fullName,
    username: user.username,
    token,
  };
}

function stripSecretsFromDb(db: Record<string, any>): Record<string, any> {
  const safeUsers = Array.isArray(db.users)
    ? db.users.map(({ passwordHash, passwordSalt, ...rest }: any) => rest)
    : [];
  return { ...db, users: safeUsers };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasStore: fs.existsSync(DB_FILE) });
  });

  // Public minimal info for login dropdowns (NO student/user/score PII)
  app.get('/api/bootstrap/public', (_req, res) => {
    const db = readDbFile();
    if (!db) {
      res.json({ initialized: false });
      return;
    }
    res.json({
      initialized: true,
      institutionName: db.institution_settings?.institutionName || 'PKBM AN-NUR',
      city: db.institution_settings?.city || 'Kota Tasikmalaya',
      leftLogoUrl: db.institution_settings?.leftLogoUrl || '',
      academic_years: db.academic_years || [],
      semesters: db.semesters || [],
    });
  });

  // One-time seed bootstrap (only succeeds if DB doesn't exist yet)
  app.post('/api/bootstrap/init', (req, res) => {
    if (fs.existsSync(DB_FILE)) {
      res.json({ ok: true, alreadyInitialized: true });
      return;
    }
    const payload = req.body?.db;
    if (!payload || !Array.isArray(payload.users)) {
      res.status(400).json({ error: 'Payload database awal tidak valid.' });
      return;
    }
    // Re-hash initial passwords with server-side scrypt
    const hashedUsers = payload.users.map((u: any) => {
      const initialPassword =
        u.username === 'admin'
          ? (process.env.INITIAL_ADMIN_PASSWORD || 'admin123')
          : (u.initialPassword || 'guru123');
      const { salt, hash } = scryptHashPassword(initialPassword);
      const { initialPassword: _drop, ...clean } = u;
      return { ...clean, passwordHash: hash, passwordSalt: salt, hashAlgo: 'scrypt' };
    });
    writeDbFile({ ...payload, users: hashedUsers });
    res.json({ ok: true, initialized: true });
  });

  // Login with username + password
  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }
    const db = readDbFile();
    if (!db || !Array.isArray(db.users)) {
      res.status(503).json({ error: 'Database belum diinisialisasi.' });
      return;
    }
    const user = db.users.find((u: any) => String(u.username).toLowerCase() === username);
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Username atau password salah, atau akun tidak aktif.' });
      return;
    }

    let valid = false;
    if (user.hashAlgo === 'scrypt' && user.passwordSalt && user.passwordHash) {
      valid = scryptVerifyPassword(password, user.passwordSalt, user.passwordHash);
    } else if (user.passwordSalt && user.passwordHash) {
      // Legacy fallback: check PBKDF2 hash via node crypto
      try {
        const derived = crypto.pbkdf2Sync(
          password,
          Buffer.from(user.passwordSalt, 'hex'),
          60000,
          32,
          'sha256'
        );
        const expected = Buffer.from(user.passwordHash, 'hex');
        valid = derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
      } catch {
        valid = false;
      }
    }

    if (!valid) {
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    const defaultYearId =
      String(req.body?.academicYearId || '').trim() ||
      db.academic_years?.find((y: any) => y.isActive)?.id ||
      db.academic_years?.[0]?.id ||
      '';
    const defaultSemId =
      String(req.body?.semesterId || '').trim() ||
      db.semesters?.find((s: any) => s.isActive)?.id ||
      db.semesters?.[0]?.id ||
      '';

    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, {
      userId: user.id,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
      academicYearId: defaultYearId,
      semesterId: defaultSemId,
      createdAt: Date.now(),
    });
    persistSessions();
    setSessionCookie(req, res, token);

    const { passwordHash: _h, passwordSalt: _s, hashAlgo: _a, ...safeUser } = user;
    res.json({ token, user: safeUser, academicYearId: defaultYearId, semesterId: defaultSemId });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token && sessions.delete(token)) {
      persistSessions();
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Return 200 { authenticated: false } when not signed in so initial boot never logs console 401 noise
  app.get('/api/auth/me', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.json({ authenticated: false });
      return;
    }
    const db = readDbFile();
    const user = db?.users?.find((u: any) => u.id === sess.userId);
    if (!user || !user.isActive) {
      clearSessionCookie(req, res);
      res.json({ authenticated: false });
      return;
    }
    const activeYearId =
      sess.academicYearId && db?.academic_years?.some((y: any) => y.id === sess.academicYearId)
        ? sess.academicYearId
        : db?.academic_years?.find((y: any) => y.isActive)?.id || db?.academic_years?.[0]?.id || '';
    const activeSemId =
      sess.semesterId && db?.semesters?.some((s: any) => s.id === sess.semesterId)
        ? sess.semesterId
        : db?.semesters?.find((s: any) => s.isActive)?.id || db?.semesters?.[0]?.id || '';
    const { passwordHash: _h, passwordSalt: _s, hashAlgo: _a, ...safeUser } = user;
    res.json({
      authenticated: true,
      user: safeUser,
      academicYearId: activeYearId,
      semesterId: activeSemId,
    });
  });

  app.post('/api/auth/context', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
      return;
    }
    const academicYearId = String(req.body?.academicYearId || '').trim();
    const semesterId = String(req.body?.semesterId || '').trim();
    const stored = sessions.get(sess.token);
    if (stored) {
      if (academicYearId) stored.academicYearId = academicYearId;
      if (semesterId) stored.semesterId = semesterId;
      sessions.set(sess.token, stored);
      persistSessions();
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
      return;
    }
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const targetUserId = String(req.body?.userId || sess.userId);

    if (targetUserId !== sess.userId && sess.role !== 'operator') {
      res.status(403).json({ error: 'Tidak memiliki hak akses mengubah password pengguna lain.' });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      return;
    }

    const db = readDbFile();
    if (!db) {
      res.status(503).json({ error: 'Database tidak tersedia.' });
      return;
    }
    const idx = db.users.findIndex((u: any) => u.id === targetUserId);
    if (idx === -1) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    // Require current password if changing own password
    if (targetUserId === sess.userId) {
      const u = db.users[idx];
      const ok = u.hashAlgo === 'scrypt'
        ? scryptVerifyPassword(currentPassword, u.passwordSalt, u.passwordHash)
        : false;
      if (!ok) {
        res.status(400).json({ error: 'Password lama tidak sesuai.' });
        return;
      }
    }

    const { salt, hash } = scryptHashPassword(newPassword);
    db.users[idx] = {
      ...db.users[idx],
      passwordHash: hash,
      passwordSalt: salt,
      hashAlgo: 'scrypt',
      updatedAt: new Date().toISOString(),
    };
    writeDbFile(db);
    res.json({ ok: true });
  });

  // Fetch DB scoped strictly by account role & assigned classes (sanitized, without password hashes)
  app.get('/api/db', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
      return;
    }
    const db = readDbFile();
    if (!db) {
      res.status(404).json({ error: 'Database belum dibuat.' });
      return;
    }
    const actor = Array.isArray(db.users) ? db.users.find((u: any) => u.id === sess.userId) : null;
    if (!actor || !actor.isActive) {
      res.status(401).json({ error: 'Akun tidak aktif.' });
      return;
    }
    res.json(filterDatabaseForUser(db, actor));
  });

  // Create or update user account (Operator only)
  app.post('/api/users', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess || sess.role !== 'operator') {
      res.status(403).json({ error: 'Hanya Operator yang dapat mengelola akun pengguna.' });
      return;
    }
    const db = readDbFile();
    if (!db) {
      res.status(503).json({ error: 'Database belum siap.' });
      return;
    }
    const { user, password } = req.body || {};
    if (!user?.id || !user?.username || !user?.fullName) {
      res.status(400).json({ error: 'Data pengguna tidak lengkap.' });
      return;
    }
    const cleanUsername = String(user.username).trim().toLowerCase();
    const duplicate = db.users.find(
      (u: any) => String(u.username).toLowerCase() === cleanUsername && u.id !== user.id
    );
    if (duplicate) {
      res.status(409).json({ error: `Username "${cleanUsername}" sudah digunakan.` });
      return;
    }

    const idx = db.users.findIndex((u: any) => u.id === user.id);
    const now = new Date().toISOString();
    if (idx === -1) {
      const pass = String(password || '');
      if (pass.length < 6) {
        res.status(400).json({ error: 'Password awal minimal 6 karakter.' });
        return;
      }
      const { salt, hash } = scryptHashPassword(pass);
      const homeroomClassId = String(user.homeroomClassId || '').trim();
      const assignedClassIds = normalizeAssignedClassIds(user.assignedClassIds, homeroomClassId);
      db.users.push({
        id: user.id,
        username: cleanUsername,
        fullName: String(user.fullName).trim(),
        nip: String(user.nip || '-').trim(),
        role: user.role === 'operator' ? 'operator' : 'guru',
        isActive: Boolean(user.isActive ?? true),
        phone: String(user.phone || '').trim(),
        homeroomClassId,
        assignedClassIds,
        passwordHash: hash,
        passwordSalt: salt,
        hashAlgo: 'scrypt',
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const existing = db.users[idx];
      let passwordHash = existing.passwordHash;
      let passwordSalt = existing.passwordSalt;
      let hashAlgo = existing.hashAlgo || 'scrypt';
      if (password && String(password).length > 0) {
        if (String(password).length < 6) {
          res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
          return;
        }
        const hashed = scryptHashPassword(String(password));
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
        hashAlgo = 'scrypt';
      }
      const homeroomClassId = String(user.homeroomClassId || '').trim();
      const assignedClassIds = normalizeAssignedClassIds(
        Array.isArray(user.assignedClassIds) ? user.assignedClassIds : existing.assignedClassIds,
        homeroomClassId
      );
      db.users[idx] = {
        ...existing,
        username: cleanUsername,
        fullName: String(user.fullName).trim(),
        nip: String(user.nip || '-').trim(),
        role: user.role === 'operator' ? 'operator' : 'guru',
        isActive: Boolean(user.isActive ?? true),
        phone: String(user.phone || '').trim(),
        homeroomClassId,
        assignedClassIds,
        passwordHash,
        passwordSalt,
        hashAlgo,
        updatedAt: now,
      };
    }

    writeDbFile(db);
    if (idx !== -1 && !db.users[idx].isActive) {
      revokeSessionsForUser(db.users[idx].id);
    }
    res.json({ ok: true, users: stripSecretsFromDb(db).users });
  });

  app.delete('/api/users/:id', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess || sess.role !== 'operator') {
      res.status(403).json({ error: 'Hanya Operator yang dapat menghapus akun.' });
      return;
    }
    const targetId = req.params.id;
    if (targetId === sess.userId) {
      res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang aktif.' });
      return;
    }
    const db = readDbFile();
    if (!db) {
      res.status(503).json({ error: 'Database belum siap.' });
      return;
    }
    db.users = db.users.filter((u: any) => u.id !== targetId);
    writeDbFile(db);
    revokeSessionsForUser(targetId);
    res.json({ ok: true, users: stripSecretsFromDb(db).users });
  });

  // Protected mutation endpoint enforcing role boundaries per collection
  const OPERATOR_ONLY_COLLECTIONS = new Set([
    'classes',
    'subjects',
    'teacher_assignments',
    'academic_years',
    'semesters',
    'extracurricular',
    'institution_settings',
  ]);
  const ALLOWED_COLLECTIONS = new Set([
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
    'institution_settings',
    'activity_logs',
  ]);

  app.put('/api/db/:collection', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
      return;
    }
    const collection = req.params.collection;
    if (!ALLOWED_COLLECTIONS.has(collection)) {
      res.status(400).json({ error: 'Koleksi tidak valid.' });
      return;
    }
    if (OPERATOR_ONLY_COLLECTIONS.has(collection) && sess.role !== 'operator') {
      res.status(403).json({ error: 'Hanya Operator yang memiliki izin mengubah pengaturan ini.' });
      return;
    }
    const db = readDbFile();
    if (!db) {
      res.status(503).json({ error: 'Database belum diinisialisasi.' });
      return;
    }

    const actor = Array.isArray(db.users) ? db.users.find((u: any) => u.id === sess.userId) : null;
    if (!actor || !actor.isActive) {
      res.status(401).json({ error: 'Akun tidak aktif.' });
      return;
    }

    const value = req.body?.data;
    const checked = validateAndMergeScopedWrite(db, actor, collection, value);
    if (!checked.ok) {
      res.status(checked.status).json({ error: checked.error || ACCESS_DENIED_MESSAGE });
      return;
    }

    if (collection === 'institution_settings') {
      db.institution_settings = checked.value;
    } else {
      db[collection] = checked.value;
    }

    writeDbFile(db);
    res.json({ ok: true });
  });

  // Restore full backup (Operator only, preserves existing user password hashes if missing)
  app.post('/api/db/restore', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess || sess.role !== 'operator') {
      res.status(403).json({ error: 'Hanya Operator yang dapat memulihkan backup data.' });
      return;
    }
    const current = readDbFile();
    const incoming = req.body?.backup;
    if (!incoming || !incoming.institution_settings) {
      res.status(400).json({ error: 'File backup tidak valid.' });
      return;
    }

    const merged: Record<string, any> = { ...incoming };
    if (current && Array.isArray(current.users)) {
      merged.users = Array.isArray(incoming.users)
        ? incoming.users.map((u: any) => {
            const old = current.users.find((cu: any) => cu.id === u.id || cu.username === u.username);
            if (old) {
              return {
                ...u,
                passwordHash: u.passwordHash || old.passwordHash,
                passwordSalt: u.passwordSalt || old.passwordSalt,
                hashAlgo: old.hashAlgo || 'scrypt',
              };
            }
            const hashed = scryptHashPassword('guru123');
            return { ...u, passwordHash: hashed.hash, passwordSalt: hashed.salt, hashAlgo: 'scrypt' };
          })
        : current.users;
    }

    writeDbFile(merged);
    res.json({ ok: true, db: stripSecretsFromDb(merged) });
  });

  // Dev/Prod Vite integration
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`E-RAPOR PKBM AN-NUR berjalan pada http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
