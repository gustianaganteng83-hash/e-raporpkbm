import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveRoute, ERaporDatabase, SafeUser, SessionInfo, SettingsSection } from './types';
import {
  ensureBootstrappedAndGetPublic,
  loginWithUsername,
  logoutSession,
  restoreSessionFromServer,
  saveCollectionToBackend,
  type PublicBootstrapInfo,
} from './services/dataService';
import { generateId } from './utils/crypto';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { LoginPage } from './components/LoginPage';
import { Layout } from './components/Layout';
import { DashboardView } from './components/DashboardView';
import { SubjectListView } from './components/SubjectListView';
import { SubjectDetailView } from './components/SubjectDetailView';
import {
  AchievementsView,
  AttendanceView,
  CocurricularView,
  GradeStatusView,
  StudentsView,
  TeacherNotesView,
} from './components/HomeroomViews';
import { ExtracurricularView } from './components/ExtracurricularView';
import { ReportCardView } from './components/ReportCardView';
import { SettingsView } from './components/SettingsView';
import { Loader2 } from 'lucide-react';

export interface SaveState {
  status: 'idle' | 'saving' | 'saved' | 'error';
  message?: string;
  lastSavedAt?: string;
}

const VALID_SETTINGS_SECTIONS = new Set<SettingsSection>([
  'pkbm',
  'logo',
  'kop',
  'teachers',
  'classes',
  'subjects',
  'academic_years',
  'semesters',
  'grading',
  'account',
  'backup',
]);

function routeToHash(route: ActiveRoute): string {
  switch (route.page) {
    case 'dashboard':
      return '#/dashboard';
    case 'subjects':
      return '#/mapel';
    case 'subject_detail':
      return `#/mapel/${encodeURIComponent(route.subjectId)}/${route.tab || 'penilaian'}/${route.subTab || 'sumatif'}`;
    case 'students':
      return '#/siswa';
    case 'attendance':
      return '#/absensi';
    case 'teacher_notes':
      return '#/catatan';
    case 'achievements':
      return '#/prestasi';
    case 'grade_status':
      return '#/status-nilai';
    case 'cocurricular':
      return '#/kokurikuler';
    case 'report_cards':
      return '#/rapor';
    case 'extracurricular':
      return route.extraId ? `#/ekskul/${encodeURIComponent(route.extraId)}` : '#/ekskul';
    case 'settings':
      return `#/pengaturan/${route.section}`;
  }
}

function parseRouteFromHash(hash: string, role?: 'operator' | 'guru'): ActiveRoute {
  const clean = hash.replace(/^#\/?/, '').trim();
  if (!clean || clean === 'dashboard') return { page: 'dashboard' };
  const parts = clean.split('/').map((p) => decodeURIComponent(p));
  switch (parts[0]) {
    case 'mapel':
      if (parts[1]) {
        const tab = parts[2] === 'bobot' ? 'bobot' : 'penilaian';
        const subTab =
          parts[3] === 'sas' || parts[3] === 'kirim' ? parts[3] : 'sumatif';
        return { page: 'subject_detail', subjectId: parts[1], tab, subTab };
      }
      return { page: 'subjects' };
    case 'siswa':
      return { page: 'students' };
    case 'absensi':
      return { page: 'attendance' };
    case 'catatan':
      return { page: 'teacher_notes' };
    case 'prestasi':
      return { page: 'achievements' };
    case 'status-nilai':
      return { page: 'grade_status' };
    case 'kokurikuler':
      return { page: 'cocurricular' };
    case 'rapor':
      return { page: 'report_cards' };
    case 'ekskul':
      return parts[1] ? { page: 'extracurricular', extraId: parts[1] } : { page: 'extracurricular' };
    case 'pengaturan': {
      const sec = parts[1] as SettingsSection;
      if (role !== 'operator' && sec !== 'account') {
        return { page: 'dashboard' };
      }
      if (VALID_SETTINGS_SECTIONS.has(sec)) {
        return { page: 'settings', section: sec };
      }
      return { page: 'settings', section: role === 'operator' ? 'pkbm' : 'account' };
    }
    default:
      return { page: 'dashboard' };
  }
}

interface PendingMutation {
  key: keyof ERaporDatabase;
  data: ERaporDatabase[keyof ERaporDatabase];
  logAction?: string;
  logDetail?: string;
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState('');
  const [bootstrapInfo, setBootstrapInfo] = useState<PublicBootstrapInfo | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [db, setDb] = useState<ERaporDatabase | null>(null);
  const [route, setRoute] = useState<ActiveRoute>({ page: 'dashboard' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });

  const sessionRef = useRef<SessionInfo | null>(null);
  const dbRef = useRef<ERaporDatabase | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightCountRef = useRef(0);
  const debounceTimersRef = useRef<Map<string, number>>(new Map());
  const queuedPayloadsRef = useRef<Map<string, PendingMutation>>(new Map());
  const failedPayloadsRef = useRef<Map<string, PendingMutation>>(new Map());

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = generateId('toast');
    setToasts((prev) => [...prev, { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const navigate = useCallback(
    (next: ActiveRoute) => {
      const role = sessionRef.current?.user.role;
      if (next.page === 'settings' && role !== 'operator' && next.section !== 'account') {
        const guarded: ActiveRoute = { page: 'dashboard' };
        setRoute(guarded);
        window.location.hash = routeToHash(guarded);
        return;
      }
      setRoute(next);
      const targetHash = routeToHash(next);
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    },
    []
  );

  // Sync browser back/forward hash navigation
  useEffect(() => {
    const onHashChange = () => {
      const activeSess = sessionRef.current;
      if (!activeSess) return;
      setRoute(parseRouteFromHash(window.location.hash, activeSess.user.role));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Boot: ensure backend initialized + restore active HttpOnly session if present
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const info = await ensureBootstrappedAndGetPublic();
        if (!active) return;
        setBootstrapInfo(info);

        const restored = await restoreSessionFromServer();
        if (!active) return;
        if (restored) {
          setSession(restored.session);
          setDb(restored.database);
          const initialRoute = parseRouteFromHash(window.location.hash, restored.session.user.role);
          setRoute(initialRoute);
          const expectedHash = routeToHash(initialRoute);
          if (window.location.hash !== expectedHash) {
            window.location.hash = expectedHash;
          }
        }
      } catch (err) {
        if (active) setBootError(err instanceof Error ? err.message : 'Gagal menghubungi server.');
      } finally {
        if (active) setBooting(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  // Warn user if leaving tab with unsaved/failed writes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (queuedPayloadsRef.current.size > 0 || failedPayloadsRef.current.size > 0 || inFlightCountRef.current > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Serialized save executor prevents concurrent overwrites and stale activity_logs
  const executeSerializedSave = useCallback(
    <K extends keyof ERaporDatabase>(
      key: K,
      data: ERaporDatabase[K],
      logAction?: string,
      logDetail?: string,
      silent?: boolean
    ): Promise<void> => {
      const activeSess = sessionRef.current;
      if (!activeSess) return Promise.resolve();

      inFlightCountRef.current += 1;
      setSaveState((prev) => ({ ...prev, status: 'saving', message: 'Menyimpan...' }));

      const run = async () => {
        const currentSess = sessionRef.current;
        if (!currentSess) return;
        try {
          await saveCollectionToBackend(key, data, currentSess.token);
          failedPayloadsRef.current.delete(String(key));

          let nextLogs: ERaporDatabase['activity_logs'] | null = null;
          if (logAction) {
            const newLog: ERaporDatabase['activity_logs'][number] = {
              id: generateId('log'),
              userId: currentSess.user.id,
              userName: currentSess.user.fullName,
              role: currentSess.user.role,
              action: logAction,
              detail: logDetail || '',
              timestamp: new Date().toISOString(),
            };
            const baseLogs = dbRef.current?.activity_logs || [];
            nextLogs = [newLog, ...baseLogs].slice(0, 120);
            try {
              await saveCollectionToBackend('activity_logs', nextLogs, currentSess.token);
            } catch {
              // Non-fatal: primary collection write already succeeded
            }
          }

          setDb((prev) => {
            if (!prev) return prev;
            const updated: ERaporDatabase = {
              ...prev,
              [key]: data,
              activity_logs: nextLogs ?? prev.activity_logs,
            };
            dbRef.current = updated;
            return updated;
          });

          if (inFlightCountRef.current <= 1 && failedPayloadsRef.current.size === 0 && queuedPayloadsRef.current.size === 0) {
            const nowStr = new Date().toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            setSaveState({ status: 'saved', message: 'Tersimpan', lastSavedAt: nowStr });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke database.';
          failedPayloadsRef.current.set(String(key), {
            key,
            data,
            logAction,
            logDetail,
          });
          setSaveState({ status: 'error', message: 'Gagal menyimpan' });
          if (!silent) {
            pushToast('error', msg);
          }
          throw err;
        } finally {
          inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        }
      };

      const nextPromise = saveChainRef.current.then(run, run);
      saveChainRef.current = nextPromise.catch(() => {});
      return nextPromise;
    },
    [pushToast]
  );

  const handleSaveCollection = useCallback(
    async <K extends keyof ERaporDatabase>(
      key: K,
      data: ERaporDatabase[K],
      logAction?: string,
      logDetail?: string
    ) => {
      // Clear any pending debounced write for the same collection so manual save wins cleanly
      const existingTimer = debounceTimersRef.current.get(String(key));
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        debounceTimersRef.current.delete(String(key));
      }
      queuedPayloadsRef.current.delete(String(key));
      await executeSerializedSave(key, data, logAction, logDetail, false);
    },
    [executeSerializedSave]
  );

  // Debounced auto-save per collection key (700ms default)
  const handleAutoSaveCollection = useCallback(
    <K extends keyof ERaporDatabase>(
      key: K,
      data: ERaporDatabase[K],
      logAction?: string,
      logDetail?: string,
      delayMs = 700
    ) => {
      if (!sessionRef.current) return;
      const k = String(key);
      queuedPayloadsRef.current.set(k, { key, data, logAction, logDetail });
      setSaveState((prev) => ({ ...prev, status: 'saving', message: 'Menyimpan...' }));

      const oldTimer = debounceTimersRef.current.get(k);
      if (oldTimer !== undefined) window.clearTimeout(oldTimer);

      const timerId = window.setTimeout(() => {
        debounceTimersRef.current.delete(k);
        const pending = queuedPayloadsRef.current.get(k);
        queuedPayloadsRef.current.delete(k);
        if (!pending) return;
        void executeSerializedSave(
          pending.key,
          pending.data,
          pending.logAction,
          pending.logDetail,
          true
        ).catch(() => {
          // Keep payload inside failedPayloadsRef so Retry button can resend it
        });
      }, delayMs);

      debounceTimersRef.current.set(k, timerId);
    },
    [executeSerializedSave]
  );

  // Flush pending debounced auto-saves immediately when tab is hidden or navigated away
  useEffect(() => {
    const flushQueuedSaves = () => {
      if (!sessionRef.current || queuedPayloadsRef.current.size === 0) return;
      for (const timer of debounceTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      debounceTimersRef.current.clear();
      const pendingList = Array.from(queuedPayloadsRef.current.values());
      queuedPayloadsRef.current.clear();
      for (const pending of pendingList) {
        void executeSerializedSave(
          pending.key,
          pending.data,
          pending.logAction,
          pending.logDetail,
          true
        ).catch(() => {});
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushQueuedSaves();
    };
    window.addEventListener('pagehide', flushQueuedSaves);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushQueuedSaves);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [executeSerializedSave]);

  const handleRetryFailedSaves = useCallback(async () => {
    const entries = Array.from(failedPayloadsRef.current.values());
    if (entries.length === 0) return;
    let okCount = 0;
    for (const item of entries) {
      try {
        await executeSerializedSave(item.key, item.data, item.logAction, item.logDetail, true);
        okCount += 1;
      } catch {
        // leave in failedPayloadsRef
      }
    }
    if (okCount === entries.length) {
      pushToast('success', 'Seluruh perubahan yang tertunda berhasil disimpan.');
    } else {
      pushToast('error', 'Sebagian data masih gagal disimpan. Periksa koneksi server Anda.');
    }
  }, [executeSerializedSave, pushToast]);

  const handleLogin = async (params: {
    username: string;
    password: string;
    academicYearId: string;
    semesterId: string;
  }) => {
    const res = await loginWithUsername(params);
    setSession(res.session);
    setDb(res.database);
    const nextRoute: ActiveRoute = { page: 'dashboard' };
    setRoute(nextRoute);
    window.location.hash = routeToHash(nextRoute);
    setSaveState({ status: 'idle' });
    pushToast('success', `Selamat datang, ${res.session.user.fullName}!`);
  };

  const handleLogout = async () => {
    // Clear pending debounce timers on explicit logout
    for (const timer of debounceTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    debounceTimersRef.current.clear();
    queuedPayloadsRef.current.clear();
    failedPayloadsRef.current.clear();

    await logoutSession(session?.token);
    setSession(null);
    setDb(null);
    setRoute({ page: 'dashboard' });
    window.location.hash = '';
    setSaveState({ status: 'idle' });
  };

  const handleUsersChanged = (users: SafeUser[]) => {
    setDb((prev) => (prev ? { ...prev, users } : prev));
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F0F3F5]">
        <div className="flex items-center gap-3 text-slate-600 text-sm">
          <Loader2 className="w-5 h-5 animate-spin text-[#0D6EFD]" />
          Memuat E-RAPOR PKBM AN-NUR...
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F0F3F5] p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-md p-6 text-center space-y-3">
          <h1 className="text-base font-bold text-slate-900">Koneksi Database Gagal</h1>
          <p className="text-sm text-slate-600">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {!session || !db ? (
        <LoginPage bootstrapInfo={bootstrapInfo} onLogin={handleLogin} />
      ) : (
        <Layout
          db={db}
          user={session.user}
          academicYearId={session.academicYearId}
          semesterId={session.semesterId}
          route={route}
          saveState={saveState}
          storageMode={session.storageMode}
          onRetrySave={handleRetryFailedSaves}
          onNavigate={navigate}
          onLogout={handleLogout}
        >
          {route.page === 'dashboard' && (
            <DashboardView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onNavigate={navigate}
            />
          )}
          {route.page === 'subjects' && (
            <SubjectListView
              db={db}
              user={session.user}
              semesterId={session.semesterId}
              onNavigate={navigate}
            />
          )}
          {route.page === 'subject_detail' && (
            <SubjectDetailView
              db={db}
              user={session.user}
              subjectId={route.subjectId}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              initialTab={route.tab}
              initialSubTab={route.subTab}
              onNavigate={navigate}
              onSaveCollection={handleSaveCollection}
              onAutoSaveCollection={handleAutoSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'students' && (
            <StudentsView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onSaveCollection={handleSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'attendance' && (
            <AttendanceView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onSaveCollection={handleSaveCollection}
              onAutoSaveCollection={handleAutoSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'teacher_notes' && (
            <TeacherNotesView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onSaveCollection={handleSaveCollection}
              onAutoSaveCollection={handleAutoSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'achievements' && (
            <AchievementsView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onSaveCollection={handleSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'grade_status' && (
            <GradeStatusView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
            />
          )}
          {route.page === 'cocurricular' && (
            <CocurricularView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onSaveCollection={handleSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'report_cards' && (
            <ReportCardView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              onToast={pushToast}
            />
          )}
          {route.page === 'extracurricular' && (
            <ExtracurricularView
              db={db}
              user={session.user}
              academicYearId={session.academicYearId}
              semesterId={session.semesterId}
              selectedExtraId={route.extraId}
              onSaveCollection={handleSaveCollection}
              onAutoSaveCollection={handleAutoSaveCollection}
              onToast={pushToast}
            />
          )}
          {route.page === 'settings' && (
            <SettingsView
              db={db}
              user={session.user}
              section={route.section}
              token={session.token}
              storageMode={session.storageMode}
              onSaveCollection={handleSaveCollection}
              onAutoSaveCollection={handleAutoSaveCollection}
              onUsersChanged={handleUsersChanged}
              onDatabaseReplaced={(nextDb) => setDb(nextDb)}
              onToast={pushToast}
            />
          )}
        </Layout>
      )}
      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </ErrorBoundary>
  );
}
