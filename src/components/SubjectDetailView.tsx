import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  ActiveRoute,
  AssessmentWeight,
  ERaporDatabase,
  GradeSubmission,
  SafeUser,
  SasScore,
  SummativeAssessment,
  SummativeScore,
} from '../types';
import {
  buildCompetencyDescription,
  buildSasScoreId,
  buildSubmissionId,
  buildSummativeNote,
  buildSummativeScoreId,
  computeSubjectGradeSummaries,
  evaluateSubmissionReadiness,
  getNextHNumber,
  SUBMISSION_STATUS_LABEL,
  validateScoreValue,
  validateWeights,
} from '../utils/grading';
import {
  ACCESS_DENIED_MESSAGE,
  canUserAccessSubject,
} from '../utils/access';
import {
  exportSubjectGradeTemplateExcel,
  parseGradeImportFile,
  type GradeImportParseResult,
} from '../utils/gradeExcel';
import { generateId } from '../utils/crypto';

interface SubjectDetailViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  subjectId: string;
  academicYearId: string;
  semesterId: string;
  initialTab?: 'bobot' | 'penilaian';
  initialSubTab?: 'sumatif' | 'sas' | 'kirim';
  onNavigate: (route: ActiveRoute) => void;
  onSaveCollection: <K extends keyof ERaporDatabase>(
    key: K,
    data: ERaporDatabase[K],
    logAction?: string,
    logDetail?: string
  ) => Promise<void>;
  onAutoSaveCollection?: <K extends keyof ERaporDatabase>(
    key: K,
    data: ERaporDatabase[K],
    logAction?: string,
    logDetail?: string,
    delayMs?: number
  ) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const SubjectDetailView: React.FC<SubjectDetailViewProps> = ({
  db,
  user,
  subjectId,
  academicYearId,
  semesterId,
  initialTab = 'penilaian',
  initialSubTab = 'sumatif',
  onNavigate,
  onSaveCollection,
  onAutoSaveCollection,
  onToast,
}) => {
  const subject = db.subjects.find((s) => s.id === subjectId);
  const classRoom = db.classes.find((c) => c.id === subject?.classId);
  const isOperator = user.role === 'operator';

  const [mainTab, setMainTab] = useState<'bobot' | 'penilaian'>(initialTab);
  const [subTab, setSubTab] = useState<'sumatif' | 'sas' | 'kirim'>(initialSubTab);
  const [selectedHId, setSelectedHId] = useState<string>('');
  const [showRekap, setShowRekap] = useState(false);

  // H Modal state
  const [hModalOpen, setHModalOpen] = useState(false);
  const [editingH, setEditingH] = useState<SummativeAssessment | null>(null);
  const [hForm, setHForm] = useState({
    hNumber: 1,
    title: '',
    topic: '',
    date: new Date().toISOString().slice(0, 10),
    description: '',
  });

  // Confirm delete H modal
  const [confirmDeleteH, setConfirmDeleteH] = useState<SummativeAssessment | null>(null);

  // Excel import state
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [importPreview, setImportPreview] = useState<GradeImportParseResult | null>(null);
  const [importConfirmOverwrite, setImportConfirmOverwrite] = useState(false);
  const [importing, setImporting] = useState(false);

  // Draft scores state (isolated per H / SAS so typing never writes prematurely)
  const [hDraft, setHDraft] = useState<Record<string, { score: string; note: string }>>({});
  const [sasDraft, setSasDraft] = useState<
    Record<string, { ptsScore: string; score: string; note: string; description: string }>
  >({});

  // Weight state
  const existingWeight = db.assessment_weights.find(
    (w) => w.subjectId === subjectId && w.classId === subject?.classId && w.semesterId === semesterId
  );
  const currentWeight: AssessmentWeight = useMemo(
    () =>
      existingWeight || {
        id: `${subjectId}__${subject?.classId || ''}__${semesterId}`,
        subjectId,
        classId: subject?.classId || '',
        academicYearId,
        semesterId,
        summativeWeight: db.institution_settings.defaultSummativeWeight,
        sasWeight: db.institution_settings.defaultSasWeight,
        updatedAt: '',
      },
    [existingWeight, subjectId, subject?.classId, academicYearId, semesterId, db.institution_settings]
  );
  const [sumWeightInput, setSumWeightInput] = useState(String(currentWeight.summativeWeight));
  const [sasWeightInput, setSasWeightInput] = useState(String(currentWeight.sasWeight));

  useEffect(() => {
    setSumWeightInput(String(currentWeight.summativeWeight));
    setSasWeightInput(String(currentWeight.sasWeight));
  }, [currentWeight.summativeWeight, currentWeight.sasWeight, subjectId]);

  const classId = subject?.classId || '';
  const classStudents = useMemo(
    () =>
      db.students
        .filter((s) => s.classId === classId && s.isActive)
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id')),
    [db.students, classId]
  );

  const assessments = useMemo(
    () =>
      db.summative_assessments
        .filter((a) => a.subjectId === subjectId && a.classId === classId && a.semesterId === semesterId)
        .sort((a, b) => a.hNumber - b.hNumber),
    [db.summative_assessments, subjectId, classId, semesterId]
  );

  useEffect(() => {
    if (assessments.length === 0) {
      setSelectedHId('');
    } else if (!assessments.some((a) => a.id === selectedHId)) {
      setSelectedHId(assessments[0].id);
    }
  }, [assessments, selectedHId]);

  const activeAssessment = assessments.find((a) => a.id === selectedHId) || null;
  const lastHydratedHKeyRef = useRef<string>('');
  const lastHydratedSasKeyRef = useRef<string>('');

  // Hydrate H draft only when switching active H / subject (so background auto-save never overwrites typing)
  useEffect(() => {
    if (!activeAssessment) {
      lastHydratedHKeyRef.current = '';
      setHDraft({});
      return;
    }
    const key = `${subjectId}__${activeAssessment.id}__${classStudents.length}`;
    if (lastHydratedHKeyRef.current === key) return;
    lastHydratedHKeyRef.current = key;
    const draft: Record<string, { score: string; note: string }> = {};
    const autoBackfillRecords: SummativeScore[] = [];
    const now = new Date().toISOString();
    const locked =
      !isOperator &&
      db.grade_submissions.some(
        (g) =>
          g.subjectId === subjectId &&
          g.classId === classId &&
          g.semesterId === semesterId &&
          (g.status === 'sudah_dikirim' || g.status === 'diverifikasi')
      );

    for (const stu of classStudents) {
      const m = db.summative_scores.find(
        (sc) =>
          sc.assessmentId === activeAssessment.id &&
          sc.subjectId === subjectId &&
          sc.studentId === stu.id
      );
      const rawNote = (m?.note || '').trim();
      const autoNote =
        m && m.score !== null && !rawNote
          ? buildSummativeNote(activeAssessment, m.score)
          : '';
      const finalNote = rawNote || autoNote;
      draft[stu.id] = {
        score: m && m.score !== null ? String(m.score) : '',
        note: finalNote,
      };
      if (autoNote && !locked) {
        autoBackfillRecords.push({
          id: buildSummativeScoreId(activeAssessment.id, stu.id),
          assessmentId: activeAssessment.id,
          subjectId,
          classId,
          studentId: stu.id,
          score: m?.score ?? null,
          note: autoNote,
          updatedAt: now,
        });
      }
    }
    setHDraft(draft);

    if (autoBackfillRecords.length > 0 && onAutoSaveCollection && !locked) {
      const backfillMap = new Map(autoBackfillRecords.map((r) => [r.id, r]));
      const nextScores = db.summative_scores.map((sc) => backfillMap.get(sc.id) || sc);
      for (const r of autoBackfillRecords) {
        if (!nextScores.some((sc) => sc.id === r.id)) nextScores.push(r);
      }
      onAutoSaveCollection('summative_scores', nextScores);
    }
  }, [activeAssessment, classStudents, db.summative_scores, db.grade_submissions, subjectId, classId, semesterId, isOperator, onAutoSaveCollection]);

  // Hydrate SAS draft only when switching subject / class / semester
  useEffect(() => {
    const key = `${subjectId}__${classId}__${semesterId}__${classStudents.length}`;
    if (lastHydratedSasKeyRef.current === key) return;
    lastHydratedSasKeyRef.current = key;
    const draft: Record<string, { ptsScore: string; score: string; note: string; description: string }> = {};
    for (const stu of classStudents) {
      const m = db.sas_scores.find(
        (sc) =>
          sc.subjectId === subjectId &&
          sc.classId === classId &&
          sc.semesterId === semesterId &&
          sc.studentId === stu.id
      );
      draft[stu.id] = {
        ptsScore: m && m.ptsScore !== null && m.ptsScore !== undefined ? String(m.ptsScore) : '',
        score: m && m.score !== null ? String(m.score) : '',
        note: m?.note || '',
        description: m?.description || '',
      };
    }
    setSasDraft(draft);
  }, [subjectId, classId, semesterId, classStudents, db.sas_scores]);

  // Helpers to schedule debounced auto-save without interrupting user input
  const scheduleWeightAutoSave = (wSum: number, wSas: number) => {
    if (!onAutoSaveCollection || !subject || !canEditWeight) return;
    const check = validateWeights(wSum, wSas);
    if (!check.valid) return;
    const updatedWeight: AssessmentWeight = {
      ...currentWeight,
      summativeWeight: wSum,
      sasWeight: wSas,
      updatedAt: new Date().toISOString(),
    };
    const nextList = existingWeight
      ? db.assessment_weights.map((w) => (w.id === existingWeight.id ? updatedWeight : w))
      : [...db.assessment_weights, updatedWeight];
    onAutoSaveCollection('assessment_weights', nextList);
  };

  const scheduleHAutoSave = (nextDraft: Record<string, { score: string; note: string }>) => {
    if (!onAutoSaveCollection || !activeAssessment || isLockedForTeacher) return;
    const now = new Date().toISOString();
    const updatedRecords: SummativeScore[] = [];
    for (const stu of classStudents) {
      const row = nextDraft[stu.id] || { score: '', note: '' };
      const check = validateScoreValue(row.score);
      if (!check.valid) return;
      updatedRecords.push({
        id: buildSummativeScoreId(activeAssessment.id, stu.id),
        assessmentId: activeAssessment.id,
        subjectId,
        classId,
        studentId: stu.id,
        score: check.value,
        note: row.note.trim(),
        updatedAt: now,
      });
    }
    const preserved = db.summative_scores.filter((sc) => sc.assessmentId !== activeAssessment.id);
    onAutoSaveCollection('summative_scores', [...preserved, ...updatedRecords]);
  };

  const scheduleSasAutoSave = (
    nextDraft: Record<string, { ptsScore: string; score: string; note: string; description: string }>
  ) => {
    if (!onAutoSaveCollection || isLockedForTeacher) return;
    const now = new Date().toISOString();
    const updatedRecords: SasScore[] = [];
    for (const stu of classStudents) {
      const row = nextDraft[stu.id] || { ptsScore: '', score: '', note: '', description: '' };
      const checkSas = validateScoreValue(row.score);
      const checkPts = validateScoreValue(row.ptsScore);
      if (!checkSas.valid || !checkPts.valid) return;
      updatedRecords.push({
        id: buildSasScoreId(subjectId, classId, semesterId, stu.id),
        subjectId,
        classId,
        academicYearId,
        semesterId,
        studentId: stu.id,
        score: checkSas.value,
        ptsScore: checkPts.value,
        note: row.note.trim(),
        description: row.description.trim(),
        updatedAt: now,
      });
    }
    const preserved = db.sas_scores.filter(
      (sc) => !(sc.subjectId === subjectId && sc.classId === classId && sc.semesterId === semesterId)
    );
    onAutoSaveCollection('sas_scores', [...preserved, ...updatedRecords]);
  };

  const existingSubmission = db.grade_submissions.find(
    (g) => g.subjectId === subjectId && g.classId === classId && g.semesterId === semesterId
  );

  const isLockedForTeacher =
    !isOperator &&
    (existingSubmission?.status === 'sudah_dikirim' ||
      existingSubmission?.status === 'diverifikasi');

  const canEditWeight =
    !isLockedForTeacher && (isOperator || db.institution_settings.allowTeacherEditWeight);

  const summaries = useMemo(
    () =>
      computeSubjectGradeSummaries({
        students: db.students,
        assessments: db.summative_assessments,
        summativeScores: db.summative_scores,
        sasScores: db.sas_scores,
        weight: currentWeight,
        subjectId,
        classId,
        semesterId,
      }),
    [db.students, db.summative_assessments, db.summative_scores, db.sas_scores, currentWeight, subjectId, classId, semesterId]
  );

  const readiness = useMemo(
    () =>
      evaluateSubmissionReadiness({
        summaries,
        assessmentCount: assessments.length,
        weight: currentWeight,
        requireAllScoresBeforeSubmit: db.institution_settings.requireAllScoresBeforeSubmit,
        currentStatus: existingSubmission?.status,
      }),
    [summaries, assessments.length, currentWeight, db.institution_settings.requireAllScoresBeforeSubmit, existingSubmission?.status]
  );

  const [submitNote, setSubmitNote] = useState('');

  if (!isOperator && (!subject || !canUserAccessSubject(user, subject, db.classes, db.subjects, db.teacher_assignments))) {
    return (
      <div className="bg-white border border-red-200 rounded-md p-8 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
        <h1 className="text-base font-bold text-red-700">{ACCESS_DENIED_MESSAGE}</h1>
        <p className="text-sm text-slate-600">
          Mata pelajaran atau kelas yang Anda coba buka tidak termasuk dalam penugasan akun Anda.
        </p>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'subjects' })}
          className="px-4 py-2 text-sm bg-[#0D6EFD] text-white rounded cursor-pointer"
        >
          Kembali ke Daftar Mapel
        </button>
      </div>
    );
  }

  if (!subject) {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-8 text-center">
        <p className="text-sm text-slate-600 mb-4">Mata pelajaran tidak ditemukan.</p>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'subjects' })}
          className="px-4 py-2 text-sm bg-[#0D6EFD] text-white rounded cursor-pointer"
        >
          Kembali ke Daftar Mapel
        </button>
      </div>
    );
  }

  // Weight Save Handler
  const handleSaveWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    const wSum = Number(sumWeightInput);
    const wSas = Number(sasWeightInput);
    const check = validateWeights(wSum, wSas);
    if (!check.valid) {
      onToast('error', check.message || 'Bobot tidak valid.');
      return;
    }
    const updatedWeight: AssessmentWeight = {
      ...currentWeight,
      summativeWeight: wSum,
      sasWeight: wSas,
      updatedAt: new Date().toISOString(),
    };
    const nextList = existingWeight
      ? db.assessment_weights.map((w) => (w.id === existingWeight.id ? updatedWeight : w))
      : [...db.assessment_weights, updatedWeight];

    await onSaveCollection(
      'assessment_weights',
      nextList,
      'Atur Bobot Penilaian',
      `${subject.name} (${classRoom?.name || ''}): Sumatif ${wSum}% / SAS ${wSas}%`
    );
    onToast('success', 'Bobot penilaian berhasil disimpan. Nilai akhir otomatis diperbarui.');
  };

  // Add / Edit H Handlers
  const openAddHModal = () => {
    const nextNum = getNextHNumber(assessments);
    setEditingH(null);
    setHForm({
      hNumber: nextNum,
      title: `Penilaian Sumatif H${nextNum}`,
      topic: '',
      date: new Date().toISOString().slice(0, 10),
      description: '',
    });
    setHModalOpen(true);
  };

  const openEditHModal = (item: SummativeAssessment) => {
    setEditingH(item);
    setHForm({
      hNumber: item.hNumber,
      title: item.title,
      topic: item.topic,
      date: item.date,
      description: item.description,
    });
    setHModalOpen(true);
  };

  const handleSaveH = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hForm.title.trim() || !hForm.topic.trim()) {
      onToast('error', 'Judul penilaian dan materi/bab wajib diisi.');
      return;
    }
    const num = Number(hForm.hNumber);
    if (!Number.isFinite(num) || num < 1) {
      onToast('error', 'Nomor H harus berupa angka positif.');
      return;
    }
    const now = new Date().toISOString();
    if (editingH) {
      const updatedAssessment: SummativeAssessment = {
        ...editingH,
        hNumber: num,
        code: `H${num}`,
        title: hForm.title.trim(),
        topic: hForm.topic.trim(),
        date: hForm.date,
        description: hForm.description.trim(),
      };
      const updated = db.summative_assessments.map((a) =>
        a.id === editingH.id ? updatedAssessment : a
      );
      await onSaveCollection(
        'summative_assessments',
        updated,
        'Edit Penilaian H',
        `${subject.name} H${num}: ${hForm.topic.trim()}`
      );

      // Refresh auto-generated notes for this H without overwriting custom manual notes
      let changedAnyNote = false;
      const nextScores = db.summative_scores.map((sc) => {
        if (sc.assessmentId !== editingH.id || sc.score === null) return sc;
        const oldAuto = buildSummativeNote(editingH, sc.score);
        const currentNote = (sc.note || '').trim();
        if (!currentNote || currentNote === oldAuto) {
          const newAuto = buildSummativeNote(updatedAssessment, sc.score);
          if (newAuto !== currentNote) {
            changedAnyNote = true;
            return { ...sc, note: newAuto, updatedAt: now };
          }
        }
        return sc;
      });
      if (changedAnyNote) {
        await onSaveCollection('summative_scores', nextScores);
      }
      if (selectedHId === editingH.id) {
        setHDraft((prev) => {
          const next = { ...prev };
          for (const stu of classStudents) {
            const row = next[stu.id];
            if (!row) continue;
            const parsed = validateScoreValue(row.score);
            if (!parsed.valid || parsed.value === null) continue;
            const oldAuto = buildSummativeNote(editingH, parsed.value);
            const currentNote = row.note.trim();
            if (!currentNote || currentNote === oldAuto) {
              next[stu.id] = {
                ...row,
                note: buildSummativeNote(updatedAssessment, parsed.value),
              };
            }
          }
          return next;
        });
      }

      setHModalOpen(false);
      onToast('success', `Penilaian H${num} berhasil diperbarui.`);
    } else {
      const newId = generateId(`sum_${subject.code || 'h'}${num}`);
      const newItem: SummativeAssessment = {
        id: newId,
        subjectId,
        classId,
        academicYearId,
        semesterId,
        hNumber: num,
        code: `H${num}`,
        title: hForm.title.trim(),
        topic: hForm.topic.trim(),
        date: hForm.date,
        description: hForm.description.trim(),
        createdAt: now,
      };
      await onSaveCollection(
        'summative_assessments',
        [...db.summative_assessments, newItem],
        'Tambah Penilaian H',
        `${subject.name} H${num}: ${hForm.topic.trim()}`
      );
      setSelectedHId(newId);
      setShowRekap(false);
      setHModalOpen(false);
      onToast('success', `Penilaian H${num} berhasil ditambahkan.`);
    }
  };

  const handleDeleteH = async () => {
    if (!confirmDeleteH) return;
    const nextAssessments = db.summative_assessments.filter((a) => a.id !== confirmDeleteH.id);
    const nextScores = db.summative_scores.filter((sc) => sc.assessmentId !== confirmDeleteH.id);
    await onSaveCollection(
      'summative_assessments',
      nextAssessments,
      'Hapus Penilaian H',
      `${subject.name} ${confirmDeleteH.code}: ${confirmDeleteH.topic}`
    );
    await onSaveCollection('summative_scores', nextScores);
    setConfirmDeleteH(null);
    onToast('success', `${confirmDeleteH.code} beserta nilainya berhasil dihapus.`);
  };

  // Save Summative Scores for selected H ONLY
  const handleSaveHScores = async () => {
    if (!activeAssessment) return;
    const now = new Date().toISOString();
    const updatedRecords: SummativeScore[] = [];
    for (const stu of classStudents) {
      const row = hDraft[stu.id] || { score: '', note: '' };
      const check = validateScoreValue(row.score);
      if (!check.valid) {
        onToast('error', `Nilai ${stu.fullName} tidak valid: ${check.message}`);
        return;
      }
      const trimmedNote = row.note.trim();
      const noteValue =
        trimmedNote ||
        (check.value !== null ? buildSummativeNote(activeAssessment, check.value) : '');
      updatedRecords.push({
        id: buildSummativeScoreId(activeAssessment.id, stu.id),
        assessmentId: activeAssessment.id,
        subjectId,
        classId,
        studentId: stu.id,
        score: check.value,
        note: noteValue,
        updatedAt: now,
      });
    }

    // Preserve all scores from other H assessments & other subjects untouched!
    const preserved = db.summative_scores.filter(
      (sc) => sc.assessmentId !== activeAssessment.id
    );
    await onSaveCollection(
      'summative_scores',
      [...preserved, ...updatedRecords],
      'Simpan Nilai Sumatif',
      `${subject.name} ${activeAssessment.code} (${classRoom?.name || ''}) - ${classStudents.length} siswa`
    );
    onToast('success', `Nilai ${activeAssessment.code} (${activeAssessment.topic}) berhasil disimpan.`);
  };

  const handleAutoFillHNotes = () => {
    if (!activeAssessment) return;
    const hasMaterial = Boolean(
      (activeAssessment.topic || '').trim() ||
        (activeAssessment.title || '').trim() ||
        (activeAssessment.description || '').trim()
    );
    if (!hasMaterial) {
      onToast('error', `Isi materi atau deskripsi ${activeAssessment.code} terlebih dahulu.`);
      return;
    }
    const nextDraft: Record<string, { score: string; note: string }> = { ...hDraft };
    let filledCount = 0;
    for (const stu of classStudents) {
      const row = nextDraft[stu.id] || { score: '', note: '' };
      const parsed = validateScoreValue(row.score);
      if (!parsed.valid || parsed.value === null) continue;
      nextDraft[stu.id] = {
        ...row,
        note: buildSummativeNote(activeAssessment, parsed.value),
      };
      filledCount += 1;
    }
    if (filledCount === 0) {
      onToast('info', 'Belum ada nilai siswa pada penilaian ini untuk dibuatkan keterangan otomatis.');
      return;
    }
    setHDraft(nextDraft);
    scheduleHAutoSave(nextDraft);
    onToast('info', `Keterangan otomatis ${activeAssessment.code} diperbarui untuk ${filledCount} siswa.`);
  };

  // Save SAS & PTS Scores
  const handleSaveSasScores = async () => {
    const now = new Date().toISOString();
    const updatedRecords: SasScore[] = [];
    for (const stu of classStudents) {
      const row = sasDraft[stu.id] || { ptsScore: '', score: '', note: '', description: '' };
      const checkPts = validateScoreValue(row.ptsScore);
      if (!checkPts.valid) {
        onToast('error', `Nilai PTS ${stu.fullName} tidak valid: ${checkPts.message}`);
        return;
      }
      const check = validateScoreValue(row.score);
      if (!check.valid) {
        onToast('error', `Nilai SAS ${stu.fullName} tidak valid: ${check.message}`);
        return;
      }
      updatedRecords.push({
        id: buildSasScoreId(subjectId, classId, semesterId, stu.id),
        subjectId,
        classId,
        academicYearId,
        semesterId,
        studentId: stu.id,
        score: check.value,
        ptsScore: checkPts.value,
        note: row.note.trim(),
        description: row.description.trim(),
        updatedAt: now,
      });
    }

    const preserved = db.sas_scores.filter(
      (sc) => !(sc.subjectId === subjectId && sc.classId === classId && sc.semesterId === semesterId)
    );
    await onSaveCollection(
      'sas_scores',
      [...preserved, ...updatedRecords],
      'Simpan Nilai PTS & SAS',
      `${subject.name} (${classRoom?.name || ''}) - ${classStudents.length} siswa`
    );
    onToast('success', 'Nilai PTS dan SAS berhasil disimpan.');
  };

  const handleAutoFillDescriptions = () => {
    const hasMaterials = assessments.some((a) => (a.topic || a.title || a.description || '').trim().length > 0);
    if (!hasMaterials) {
      onToast('error', 'Belum ada materi atau deskripsi penilaian H. Tambahkan materi H1 terlebih dahulu.');
      return;
    }
    const nextDraft = { ...sasDraft };
    for (const sum of summaries) {
      const generated = buildCompetencyDescription(assessments, sum.hScores, sum.finalScore, subject.name);
      nextDraft[sum.studentId] = {
        ptsScore: nextDraft[sum.studentId]?.ptsScore ?? '',
        score: nextDraft[sum.studentId]?.score ?? '',
        note: nextDraft[sum.studentId]?.note ?? '',
        description: generated,
      };
    }
    setSasDraft(nextDraft);
    scheduleSasAutoSave(nextDraft);
    onToast('info', 'Capaian pembelajaran diisi otomatis dari materi guru. Silakan tinjau atau edit sebelum mencetak rapor.');
  };

  const handleExportTemplate = (includeExistingScores: boolean) => {
    if (!classRoom) return;
    const semLabel = db.semesters.find((s) => s.id === semesterId)?.label || 'Ganjil';
    exportSubjectGradeTemplateExcel({
      students: db.students,
      assessments: db.summative_assessments,
      summativeScores: db.summative_scores,
      sasScores: db.sas_scores,
      subject,
      classRoom,
      semesterId,
      semesterLabel: semLabel,
      weight: currentWeight,
      includeExistingScores,
    });
    onToast(
      'success',
      includeExistingScores
        ? `Nilai ${subject.name} (${classRoom.name}) berhasil diekspor ke Excel.`
        : `Template Excel ${subject.name} (${classRoom.name}) berhasil diunduh.`
    );
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !classRoom) return;
    try {
      const parsed = await parseGradeImportFile({
        file,
        classStudents,
        assessments: db.summative_assessments,
        existingSummativeScores: db.summative_scores,
        existingSasScores: db.sas_scores,
        subject,
        classRoom,
        semesterId,
        weight: currentWeight,
      });
      setImportConfirmOverwrite(false);
      setImportPreview(parsed);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal membaca file Excel.');
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleConfirmImportExcel = async () => {
    if (!importPreview || !classRoom) return;
    if (importPreview.metadataMismatch) {
      onToast('error', importPreview.metadataMismatch);
      return;
    }
    const validRows = importPreview.rows.filter((r) => r.isValid);
    if (validRows.length === 0) {
      onToast('error', 'Tidak ada baris valid untuk disimpan.');
      return;
    }
    if (importPreview.conflictCount > 0 && !importConfirmOverwrite) {
      onToast('error', 'Centang kotak konfirmasi sebelum menimpa nilai yang sudah ada.');
      return;
    }

    setImporting(true);
    try {
      const now = new Date().toISOString();
      const nextAssessments = [...db.summative_assessments];
      const hMap = new Map<number, SummativeAssessment>();
      for (const a of assessments) hMap.set(a.hNumber, a);

      // Ensure H assessments exist for any H column that actually contains a non-null imported value
      const hNumbersWithValues = new Set<number>();
      for (const r of validRows) {
        for (const [hNumStr, val] of Object.entries(r.hScores)) {
          if (val !== null) hNumbersWithValues.add(Number(hNumStr));
        }
      }
      let createdAssessments = false;
      for (const hNum of Array.from(hNumbersWithValues).sort((a, b) => a - b)) {
        if (!hMap.has(hNum)) {
          const newAssess: SummativeAssessment = {
            id: generateId(`sum_${subject.code || 'h'}${hNum}`),
            subjectId,
            classId,
            academicYearId,
            semesterId,
            hNumber: hNum,
            code: `H${hNum}`,
            title: `Penilaian Sumatif H${hNum}`,
            topic: `Penilaian H${hNum}`,
            description: '',
            date: now.slice(0, 10),
            createdAt: now,
          };
          hMap.set(hNum, newAssess);
          nextAssessments.push(newAssess);
          createdAssessments = true;
        }
      }

      if (createdAssessments) {
        await onSaveCollection('summative_assessments', nextAssessments);
      }

      // Merge imported summative scores without touching other assessments/classes
      const scoreMap = new Map(db.summative_scores.map((sc) => [sc.id, sc]));
      for (const r of validRows) {
        for (const [hNumStr, val] of Object.entries(r.hScores)) {
          if (val === null) continue;
          const assess = hMap.get(Number(hNumStr));
          if (!assess) continue;
          const id = buildSummativeScoreId(assess.id, r.studentId);
          const prev = scoreMap.get(id);
          const prevNote = (prev?.note || '').trim();
          const prevAutoNote = prev ? buildSummativeNote(assess, prev.score) : '';
          const shouldAutoNote = !prevNote || prevNote === prevAutoNote;
          scoreMap.set(id, {
            id,
            assessmentId: assess.id,
            subjectId,
            classId,
            studentId: r.studentId,
            score: val,
            note: shouldAutoNote ? buildSummativeNote(assess, val) : prevNote,
            updatedAt: now,
          });
        }
      }
      await onSaveCollection(
        'summative_scores',
        Array.from(scoreMap.values()),
        'Impor Nilai Excel',
        `${subject.name} (${classRoom.name}): ${validRows.length} berhasil, ${importPreview.errorCount} gagal`
      );

      // Merge imported PTS & PAS/SAS scores without losing existing descriptions/notes
      const sasMap = new Map(db.sas_scores.map((sc) => [sc.id, sc]));
      for (const r of validRows) {
        if (r.ptsScore === null && r.sasScore === null) continue;
        const id = buildSasScoreId(subjectId, classId, semesterId, r.studentId);
        const prev = sasMap.get(id);
        sasMap.set(id, {
          id,
          subjectId,
          classId,
          academicYearId,
          semesterId,
          studentId: r.studentId,
          score: r.sasScore !== null ? r.sasScore : (prev?.score ?? null),
          ptsScore: r.ptsScore !== null ? r.ptsScore : (prev?.ptsScore ?? null),
          note: prev?.note || '',
          description: prev?.description || '',
          updatedAt: now,
        });
      }
      await onSaveCollection('sas_scores', Array.from(sasMap.values()));

      // Immediately hydrate active H and SAS drafts so freshly imported scores show live right away
      if (activeAssessment) {
        const refreshedHDraft: Record<string, { score: string; note: string }> = {};
        for (const stu of classStudents) {
          const m = scoreMap.get(buildSummativeScoreId(activeAssessment.id, stu.id));
          refreshedHDraft[stu.id] = {
            score: m && m.score !== null ? String(m.score) : '',
            note: m?.note || '',
          };
        }
        setHDraft(refreshedHDraft);
        lastHydratedHKeyRef.current = `${subjectId}__${activeAssessment.id}__${classStudents.length}`;
      }
      const refreshedSasDraft: Record<
        string,
        { ptsScore: string; score: string; note: string; description: string }
      > = {};
      for (const stu of classStudents) {
        const m = sasMap.get(buildSasScoreId(subjectId, classId, semesterId, stu.id));
        refreshedSasDraft[stu.id] = {
          ptsScore: m && m.ptsScore !== null && m.ptsScore !== undefined ? String(m.ptsScore) : '',
          score: m && m.score !== null ? String(m.score) : '',
          note: m?.note || '',
          description: m?.description || '',
        };
      }
      setSasDraft(refreshedSasDraft);
      lastHydratedSasKeyRef.current = `${subjectId}__${classId}__${semesterId}__${classStudents.length}`;

      const okCount = validRows.length;
      const failCount = importPreview.errorCount;
      setImportPreview(null);
      setImportConfirmOverwrite(false);
      onToast(
        'success',
        `Impor nilai selesai: ${okCount} baris berhasil disimpan${failCount > 0 ? `, ${failCount} baris gagal dilewati` : ''}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal menyimpan hasil impor Excel.');
    } finally {
      setImporting(false);
    }
  };

  // Submission Actions
  const handleSubmissionAction = async (
    nextStatus: GradeSubmission['status'],
    defaultNote: string
  ) => {
    if (nextStatus === 'sudah_dikirim' && !readiness.canSubmit) {
      onToast('error', readiness.reasons[0] || 'Nilai belum lengkap untuk dikirim.');
      return;
    }
    const now = new Date().toISOString();
    const id = buildSubmissionId(subjectId, classId, semesterId);
    const noteText = submitNote.trim() || defaultNote;
    const historyItem = {
      status: nextStatus,
      byUserId: user.id,
      byUserName: user.fullName,
      timestamp: now,
      note: noteText,
    };

    const nextSubmission: GradeSubmission = {
      id,
      subjectId,
      classId,
      academicYearId,
      semesterId,
      teacherId: subject.teacherId || user.id,
      status: nextStatus,
      submittedAt:
        nextStatus === 'sudah_dikirim' ? now : existingSubmission?.submittedAt || now,
      verifiedAt:
        nextStatus === 'diverifikasi' ? now : existingSubmission?.verifiedAt || '',
      note: noteText,
      history: [...(existingSubmission?.history || []), historyItem],
    };

    const nextList = existingSubmission
      ? db.grade_submissions.map((g) => (g.id === existingSubmission.id ? nextSubmission : g))
      : [...db.grade_submissions, nextSubmission];

    await onSaveCollection(
      'grade_submissions',
      nextList,
      SUBMISSION_STATUS_LABEL[nextStatus],
      `${subject.name} (${classRoom?.name || ''}): ${noteText}`
    );
    setSubmitNote('');
    onToast('success', `Status nilai diperbarui menjadi "${SUBMISSION_STATUS_LABEL[nextStatus]}".`);
  };

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-md p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'subjects' })}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0D6EFD] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Daftar Mata Pelajaran
            </button>
            <h1 className="text-xl font-bold text-slate-900 truncate">{subject.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>Kelas {classRoom?.name || '-'}</span>
              <span aria-hidden="true">·</span>
              <span>Bobot: Sumatif {currentWeight.summativeWeight}% / SAS {currentWeight.sasWeight}%</span>
              <span aria-hidden="true">·</span>
              <span>{assessments.length} Penilaian H</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700">
                Status: {SUBMISSION_STATUS_LABEL[readiness.computedStatus]}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleExcelFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => handleExportTemplate(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Template Excel
            </button>
            <button
              type="button"
              onClick={() => handleExportTemplate(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Ekspor Nilai Excel
            </button>
            {!isLockedForTeacher && (
              <button
                type="button"
                onClick={() => excelInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0E7C3A] hover:bg-[#0B6630] rounded cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                IMPORT NILAI EXCEL
              </button>
            )}
          </div>
        </div>

        {isLockedForTeacher && (
          <div className="mt-3 inline-flex items-center gap-2 px-3.5 py-2 bg-amber-50 border border-amber-200 text-amber-800 rounded text-xs font-medium">
            <Lock className="w-4 h-4 shrink-0" />
            Nilai sudah dikirim (hubungi Operator untuk membuka kembali)
          </div>
        )}

        {/* Main 2-Menu Tabs: A. BOBOT | B. PENILAIAN */}
        <div className="flex items-center gap-2 border-b border-slate-200 mt-5">
          <button
            type="button"
            onClick={() => setMainTab('bobot')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              mainTab === 'bobot'
                ? 'border-[#0D6EFD] text-[#0D6EFD]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            Bobot
          </button>
          <button
            type="button"
            onClick={() => setMainTab('penilaian')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              mainTab === 'penilaian'
                ? 'border-[#0D6EFD] text-[#0D6EFD]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Edit3 className="w-4 h-4" />
            Penilaian
          </button>
        </div>

        {/* TAB A: BOBOT */}
        {mainTab === 'bobot' && (
          <form onSubmit={handleSaveWeight} className="pt-5 max-w-xl space-y-4">
            <p className="text-sm text-slate-600">
              Tentukan persentase bobot <strong>Sumatif</strong> dan <strong>SAS</strong> untuk mata pelajaran ini. Total keduanya wajib bernilai <strong>100%</strong>. Setiap perubahan bobot akan langsung memperbarui perhitungan Nilai Akhir seluruh siswa.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="weight-sum" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Bobot Sumatif (%)
                </label>
                <input
                  id="weight-sum"
                  type="number"
                  min={0}
                  max={100}
                  disabled={!canEditWeight}
                  value={sumWeightInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSumWeightInput(val);
                    const n = Number(val);
                    if (Number.isFinite(n) && n >= 0 && n <= 100) {
                      setSasWeightInput(String(100 - n));
                      scheduleWeightAutoSave(n, 100 - n);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums disabled:bg-slate-100 outline-none focus:border-[#0D6EFD]"
                />
              </div>
              <div>
                <label htmlFor="weight-sas" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Bobot SAS (%)
                </label>
                <input
                  id="weight-sas"
                  type="number"
                  min={0}
                  max={100}
                  disabled={!canEditWeight}
                  value={sasWeightInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSasWeightInput(val);
                    const n = Number(val);
                    if (Number.isFinite(n) && n >= 0 && n <= 100) {
                      setSumWeightInput(String(100 - n));
                      scheduleWeightAutoSave(100 - n, n);
                    }
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums disabled:bg-slate-100 outline-none focus:border-[#0D6EFD]"
                />
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600">
              Rumus Nilai Akhir:{' '}
              <strong className="text-slate-900">
                (Rata-rata Sumatif × {sumWeightInput || 0}%) + (Nilai SAS × {sasWeightInput || 0}%)
              </strong>
              <div className="mt-1">
                Total saat ini:{' '}
                <strong
                  className={
                    Math.abs(Number(sumWeightInput) + Number(sasWeightInput) - 100) < 0.01
                      ? 'text-emerald-700'
                      : 'text-red-600'
                  }
                >
                  {(Number(sumWeightInput) || 0) + (Number(sasWeightInput) || 0)}%
                </strong>
              </div>
            </div>
            {canEditWeight ? (
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Simpan Bobot
              </button>
            ) : (
              <p className="text-xs text-amber-700">
                {isLockedForTeacher
                  ? 'Bobot dikunci karena nilai sudah dikirim.'
                  : 'Operator mengunci perubahan bobot oleh guru.'}
              </p>
            )}
          </form>
        )}

        {/* TAB B: PENILAIAN */}
        {mainTab === 'penilaian' && (
          <div className="pt-4 space-y-4">
            {/* 3 Sub-Tabs: SUMATIF | SAS | KIRIM */}
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
              {[
                { key: 'sumatif' as const, label: '1. Sumatif (H)' },
                { key: 'sas' as const, label: '2. SAS' },
                { key: 'kirim' as const, label: '3. Kirim' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSubTab(t.key)}
                  className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                    subTab === t.key
                      ? 'bg-white text-[#0D6EFD] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* SUB-TAB 1: SUMATIF DINAMIS (H1, H2, H3, ... tanpa batas) */}
            {subTab === 'sumatif' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {assessments.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedHId(item.id);
                          setShowRekap(false);
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                          !showRekap && selectedHId === item.id
                            ? 'bg-[#0D6EFD] text-white border-[#0D6EFD]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {item.code}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowRekap(true)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                        showRekap
                          ? 'bg-[#22303C] text-white border-[#22303C]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      Rekap Nilai
                    </button>
                  </div>

                  {!isLockedForTeacher && (
                    <button
                      type="button"
                      onClick={openAddHModal}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0E7C3A] hover:bg-[#0B6630] text-white rounded cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Tambah H
                    </button>
                  )}
                </div>

                {assessments.length === 0 ? (
                  <div className="py-12 text-center border border-dashed border-slate-300 rounded">
                    <p className="text-sm text-slate-600 mb-3">
                      Belum ada penilaian Sumatif (H1, H2, dst.) untuk mata pelajaran ini.
                    </p>
                    {!isLockedForTeacher && (
                      <button
                        type="button"
                        onClick={openAddHModal}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        Tambah H1 Sekarang
                      </button>
                    )}
                  </div>
                ) : showRekap ? (
                  <div className="overflow-x-auto border border-slate-200 rounded">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3 w-10 text-center">No</th>
                          <th className="py-2.5 px-3 min-w-[200px]">Nama Siswa</th>
                          {assessments.map((a) => (
                            <th key={a.id} className="py-2.5 px-3 text-center whitespace-nowrap" title={a.topic}>
                              {a.code}
                            </th>
                          ))}
                          <th className="py-2.5 px-3 text-center bg-blue-50 text-blue-900 whitespace-nowrap">
                            Rata-rata
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {summaries.map((sum, idx) => (
                          <tr key={sum.studentId} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                            <td className="py-2.5 px-3 font-medium text-slate-800">{sum.studentName}</td>
                            {assessments.map((a) => (
                              <td key={a.id} className="py-2.5 px-3 text-center tabular-nums">
                                {sum.hScores[a.id] !== null && sum.hScores[a.id] !== undefined
                                  ? sum.hScores[a.id]
                                  : <span className="text-slate-300">-</span>}
                              </td>
                            ))}
                            <td className="py-2.5 px-3 text-center font-semibold tabular-nums bg-blue-50/50 text-blue-900">
                              {sum.summativeAverage !== null ? sum.summativeAverage : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  activeAssessment && (
                    <div className="space-y-4">
                      {/* Active H Metadata Panel */}
                      <div className="bg-slate-50 border border-slate-200 rounded p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#0D6EFD]">
                              {activeAssessment.code}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-sm font-semibold text-slate-900">
                              {activeAssessment.title}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {activeAssessment.date}
                            </span>
                          </div>
                          <div className="text-sm text-slate-700 mt-1">
                            <strong>Materi:</strong> {activeAssessment.topic}
                          </div>
                          {activeAssessment.description && (
                            <div className="text-xs text-slate-500 mt-1">
                              {activeAssessment.description}
                            </div>
                          )}
                        </div>
                        {!isLockedForTeacher && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {classStudents.length > 0 && (
                              <button
                                type="button"
                                onClick={handleAutoFillHNotes}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0D6EFD] bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                Isi Otomatis Keterangan
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditHModal(activeAssessment)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Edit {activeAssessment.code}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteH(activeAssessment)}
                              aria-label={`Hapus ${activeAssessment.code}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Score Table for Active H */}
                      <div className="overflow-x-auto border border-slate-200 rounded">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                            <tr>
                              <th className="py-2.5 px-3 w-10 text-center">No</th>
                              <th className="py-2.5 px-3 min-w-[220px]">Nama Siswa</th>
                              <th className="py-2.5 px-3 w-32 text-center">Nilai</th>
                              <th className="py-2.5 px-3 min-w-[340px]">Keterangan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {classStudents.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="py-8 text-center text-slate-500">
                                  Belum ada siswa aktif pada kelas ini.
                                </td>
                              </tr>
                            ) : (
                              classStudents.map((stu, idx) => {
                                const row = hDraft[stu.id] || { score: '', note: '' };
                                return (
                                  <tr key={stu.id} className="hover:bg-slate-50 align-top">
                                    <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">
                                      {idx + 1}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <div className="font-medium text-slate-900">{stu.fullName}</div>
                                      <div className="text-[11px] text-slate-400 tabular-nums">
                                        NIS {stu.nis}
                                      </div>
                                    </td>
                                    <td className="py-2 px-3">
                                      <input
                                        type="number"
                                        min={0}
                                        max={100}
                                        step="0.01"
                                        aria-label={`Nilai ${activeAssessment.code} ${stu.fullName}`}
                                        disabled={isLockedForTeacher}
                                        value={row.score}
                                        onChange={(e) => {
                                          const rawScore = e.target.value;
                                          const prevParsed = validateScoreValue(row.score);
                                          const prevAuto = prevParsed.valid
                                            ? buildSummativeNote(activeAssessment, prevParsed.value)
                                            : '';
                                          const nextParsed = validateScoreValue(rawScore);
                                          const currentNote = row.note.trim();
                                          const shouldAutoUpdate = !currentNote || currentNote === prevAuto;
                                          const nextNote = shouldAutoUpdate
                                            ? (nextParsed.valid
                                                ? buildSummativeNote(activeAssessment, nextParsed.value)
                                                : row.note)
                                            : row.note;
                                          const next = {
                                            ...hDraft,
                                            [stu.id]: { score: rawScore, note: nextNote },
                                          };
                                          setHDraft(next);
                                          scheduleHAutoSave(next);
                                        }}
                                        placeholder="0 - 100"
                                        className="w-full px-2.5 py-1.5 text-sm text-center tabular-nums border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                                      />
                                    </td>
                                    <td className="py-2 px-3">
                                      <textarea
                                        rows={3}
                                        aria-label={`Keterangan ${activeAssessment.code} ${stu.fullName}`}
                                        disabled={isLockedForTeacher}
                                        value={row.note}
                                        title={row.note || undefined}
                                        onChange={(e) => {
                                          const next = {
                                            ...hDraft,
                                            [stu.id]: { ...row, note: e.target.value },
                                          };
                                          setHDraft(next);
                                          scheduleHAutoSave(next);
                                        }}
                                        placeholder="Otomatis sesuai materi saat nilai diisi..."
                                        className="w-full px-2.5 py-1.5 text-xs leading-relaxed border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                                      />
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      {!isLockedForTeacher && classStudents.length > 0 && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={handleSaveHScores}
                            className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
                          >
                            <Save className="w-4 h-4" />
                            Simpan Nilai {activeAssessment.code}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                )}
              </div>
            )}

            {/* SUB-TAB 2: PENILAIAN SAS */}
            {subTab === 'sas' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Sumatif Akhir Semester (SAS)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Masukkan nilai SAS (0–100) serta deskripsi capaian kompetensi yang akan tampil di rapor siswa.
                    </p>
                  </div>
                  {!isLockedForTeacher && (
                    <button
                      type="button"
                      onClick={handleAutoFillDescriptions}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0D6EFD] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Buat Deskripsi Otomatis
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 w-10 text-center">No</th>
                        <th className="py-2.5 px-3 min-w-[180px]">Nama Siswa</th>
                        <th className="py-2.5 px-3 min-w-[104px] text-center whitespace-nowrap">Nilai PTS</th>
                        <th className="py-2.5 px-3 min-w-[120px] text-center whitespace-nowrap">Nilai PAS / SAS</th>
                        <th className="py-2.5 px-3 min-w-[150px]">Keterangan</th>
                        <th className="py-2.5 px-3 min-w-[260px]">Capaian Pembelajaran / Kompetensi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {classStudents.map((stu, idx) => {
                        const row = sasDraft[stu.id] || { ptsScore: '', score: '', note: '', description: '' };
                        return (
                          <tr key={stu.id} className="hover:bg-slate-50 align-top">
                            <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900">{stu.fullName}</div>
                              <div className="text-[11px] text-slate-400 tabular-nums">NIS {stu.nis}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                aria-label={`Nilai PTS ${stu.fullName}`}
                                disabled={isLockedForTeacher}
                                value={row.ptsScore}
                                onChange={(e) => {
                                  const next = {
                                    ...sasDraft,
                                    [stu.id]: { ...row, ptsScore: e.target.value },
                                  };
                                  setSasDraft(next);
                                  scheduleSasAutoSave(next);
                                }}
                                placeholder="0 - 100"
                                className="w-full px-2 py-1.5 text-sm text-center tabular-nums border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                aria-label={`Nilai SAS ${stu.fullName}`}
                                disabled={isLockedForTeacher}
                                value={row.score}
                                onChange={(e) => {
                                  const next = {
                                    ...sasDraft,
                                    [stu.id]: { ...row, score: e.target.value },
                                  };
                                  setSasDraft(next);
                                  scheduleSasAutoSave(next);
                                }}
                                placeholder="0 - 100"
                                className="w-full px-2.5 py-1.5 text-sm text-center tabular-nums border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                aria-label={`Keterangan SAS ${stu.fullName}`}
                                disabled={isLockedForTeacher}
                                value={row.note}
                                onChange={(e) => {
                                  const next = {
                                    ...sasDraft,
                                    [stu.id]: { ...row, note: e.target.value },
                                  };
                                  setSasDraft(next);
                                  scheduleSasAutoSave(next);
                                }}
                                placeholder="Tuntas / catatan"
                                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <textarea
                                rows={2}
                                aria-label={`Deskripsi capaian ${stu.fullName}`}
                                disabled={isLockedForTeacher}
                                value={row.description}
                                onChange={(e) => {
                                  const next = {
                                    ...sasDraft,
                                    [stu.id]: { ...row, description: e.target.value },
                                  };
                                  setSasDraft(next);
                                  scheduleSasAutoSave(next);
                                }}
                                placeholder="Kosongkan untuk otomatis dari materi H..."
                                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded outline-none focus:border-[#0D6EFD] disabled:bg-slate-100"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {!isLockedForTeacher && classStudents.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveSasScores}
                      className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
                    >
                      <Save className="w-4 h-4" />
                      Simpan Nilai SAS
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 3: KIRIM NILAI */}
            {subTab === 'kirim' && (
              <div className="space-y-4">
                {/* Readiness Summary Card */}
                <div
                  className={`p-4 border rounded flex flex-col md:flex-row md:items-start justify-between gap-4 ${
                    readiness.computedStatus === 'diverifikasi'
                      ? 'bg-emerald-50 border-emerald-200'
                      : readiness.computedStatus === 'sudah_dikirim'
                        ? 'bg-sky-50 border-sky-200'
                        : readiness.computedStatus === 'perlu_diperbaiki'
                          ? 'bg-amber-50 border-amber-200'
                          : readiness.canSubmit
                            ? 'bg-blue-50 border-blue-200'
                            : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      {readiness.canSubmit || existingSubmission?.status === 'diverifikasi' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                      )}
                      <span className="text-sm font-bold text-slate-900">
                        Status Pengiriman: {SUBMISSION_STATUS_LABEL[readiness.computedStatus]}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700">
                      Kelengkapan: <strong className="tabular-nums">{readiness.completeStudents}/{readiness.totalStudents}</strong> siswa lengkap ·{' '}
                      <strong className="tabular-nums">{readiness.assessmentCount}</strong> penilaian H · Bobot {currentWeight.summativeWeight}% Sumatif / {currentWeight.sasWeight}% SAS.
                    </p>
                    {readiness.reasons.length > 0 && existingSubmission?.status !== 'diverifikasi' && (
                      <ul className="list-disc list-inside text-xs text-red-700 pt-1">
                        {readiness.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Final Grade Preview Table */}
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 w-10 text-center">No</th>
                        <th className="py-2.5 px-3 min-w-[200px]">Nama Siswa</th>
                        <th className="py-2.5 px-3 text-center">H Terisi</th>
                        <th className="py-2.5 px-3 text-center">Rata-rata Sumatif</th>
                        <th className="py-2.5 px-3 text-center">Nilai SAS</th>
                        <th className="py-2.5 px-3 text-center bg-blue-50 text-blue-900">Nilai Akhir</th>
                        <th className="py-2.5 px-3 text-center">Predikat</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {summaries.map((sum, idx) => (
                        <tr key={sum.studentId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">{sum.studentName}</td>
                          <td className="py-2 px-3 text-center tabular-nums">
                            {sum.summativeFilledCount}/{sum.summativeTotalCount}
                          </td>
                          <td className="py-2 px-3 text-center tabular-nums">
                            {sum.summativeAverage ?? '-'}
                          </td>
                          <td className="py-2 px-3 text-center tabular-nums">
                            {sum.sasScore ?? '-'}
                          </td>
                          <td className="py-2 px-3 text-center font-bold tabular-nums bg-blue-50/50 text-blue-900">
                            {sum.finalScore ?? '-'}
                          </td>
                          <td className="py-2 px-3 text-center text-xs text-slate-700">
                            {sum.predicate}
                          </td>
                          <td className="py-2 px-3 text-center text-xs">
                            {sum.isComplete ? (
                              <span className="text-emerald-700 font-medium">Lengkap</span>
                            ) : (
                              <span className="text-amber-700 font-medium">Belum lengkap</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Submission Actions */}
                <div className="bg-slate-50 border border-slate-200 rounded p-4 space-y-3">
                  <div>
                    <label htmlFor="submit-note" className="block text-xs font-semibold text-slate-700 mb-1">
                      Catatan Pengiriman / Verifikasi (opsional)
                    </label>
                    <input
                      id="submit-note"
                      type="text"
                      value={submitNote}
                      onChange={(e) => setSubmitNote(e.target.value)}
                      placeholder="Contoh: Seluruh nilai H1–H3 dan SAS telah dicek ulang."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {!isLockedForTeacher && (
                      <button
                        type="button"
                        disabled={!readiness.canSubmit}
                        onClick={() =>
                          handleSubmissionAction('sudah_dikirim', 'Nilai dikirim oleh guru pengampu.')
                        }
                        className="inline-flex items-center gap-2 px-4 py-2 bg-[#0E7C3A] hover:bg-[#0B6630] disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-medium rounded cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        Kirim Nilai ke Rapor
                      </button>
                    )}

                    {isOperator && existingSubmission && (
                      <>
                        {existingSubmission.status !== 'diverifikasi' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleSubmissionAction('diverifikasi', 'Nilai telah diverifikasi oleh Operator.')
                            }
                            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            Verifikasi Nilai
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handleSubmissionAction('perlu_diperbaiki', 'Dibuka kembali oleh Operator untuk perbaikan nilai.')
                          }
                          className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium rounded cursor-pointer"
                        >
                          {existingSubmission.status === 'perlu_diperbaiki' ? (
                            <RotateCcw className="w-4 h-4" />
                          ) : (
                            <Unlock className="w-4 h-4" />
                          )}
                          Buka Kembali / Perlu Diperbaiki
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Submission History Timeline */}
                {existingSubmission && existingSubmission.history.length > 0 && (
                  <div className="border border-slate-200 rounded p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-3">
                      <History className="w-4 h-4 text-slate-500" />
                      Riwayat Perubahan &amp; Pengiriman Nilai
                    </div>
                    <div className="space-y-2.5">
                      {existingSubmission.history
                        .slice()
                        .reverse()
                        .map((h, i) => (
                          <div
                            key={`${h.timestamp}_${i}`}
                            className="flex items-start justify-between gap-3 text-xs pb-2 border-b border-slate-100 last:border-b-0 last:pb-0"
                          >
                            <div>
                              <span className="font-semibold text-slate-800">
                                {SUBMISSION_STATUS_LABEL[h.status]}
                              </span>{' '}
                              oleh {h.byUserName}
                              {h.note && <div className="text-slate-500 mt-0.5">{h.note}</div>}
                            </div>
                            <span className="text-slate-400 tabular-nums shrink-0">
                              {new Date(h.timestamp).toLocaleString('id-ID')}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add / Edit H Modal */}
      {hModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="h-modal-title"
            className="bg-white border border-slate-200 rounded-md w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0 bg-white">
              <h2 id="h-modal-title" className="text-base font-semibold text-slate-900">
                {editingH ? `Edit Penilaian ${editingH.code}` : `Tambah Penilaian H${hForm.hNumber}`}
              </h2>
              <button
                type="button"
                onClick={() => setHModalOpen(false)}
                aria-label="Tutup dialog"
                className="text-slate-400 hover:text-slate-700 cursor-pointer p-1 -mr-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveH} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="h-number" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nomor H
                    </label>
                    <input
                      id="h-number"
                      type="number"
                      min={1}
                      value={hForm.hNumber}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        setHForm((prev) => ({
                          ...prev,
                          hNumber: n,
                          title: editingH ? prev.title : `Penilaian Sumatif H${n || ''}`,
                        }));
                      }}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums outline-none focus:border-[#0D6EFD]"
                      required
                    />
                  </div>
                  <div className="col-span-2">
                    <label htmlFor="h-date" className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Penilaian
                    </label>
                    <input
                      id="h-date"
                      type="date"
                      value={hForm.date}
                      onChange={(e) => setHForm((prev) => ({ ...prev, date: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="h-title" className="block text-xs font-semibold text-slate-700 mb-1">
                    Judul Penilaian
                  </label>
                  <input
                    id="h-title"
                    type="text"
                    value={hForm.title}
                    onChange={(e) => setHForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="Contoh: Penilaian Sumatif H4"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="h-topic" className="block text-xs font-semibold text-slate-700 mb-1">
                    Materi atau Bab yang Dinilai
                  </label>
                  <input
                    id="h-topic"
                    type="text"
                    value={hForm.topic}
                    onChange={(e) => setHForm((prev) => ({ ...prev, topic: e.target.value }))}
                    placeholder="Contoh: Bab 4 - Penerapan Materi dalam Kehidupan"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="h-desc" className="block text-xs font-semibold text-slate-700 mb-1">
                    Deskripsi Materi (opsional)
                  </label>
                  <textarea
                    id="h-desc"
                    rows={3}
                    value={hForm.description}
                    onChange={(e) => setHForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="Ringkasan kompetensi yang diujikan pada penilaian H ini..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                  />
                </div>
                {(() => {
                  const tempItem: SummativeAssessment = {
                    id: editingH?.id || '__preview__',
                    subjectId,
                    classId,
                    academicYearId,
                    semesterId,
                    hNumber: Number(hForm.hNumber) || 1,
                    code: `H${Number(hForm.hNumber) || 1}`,
                    title: hForm.title.trim(),
                    topic: hForm.topic.trim(),
                    description: hForm.description.trim(),
                    date: hForm.date,
                    createdAt: '',
                  };
                  const merged = editingH
                    ? assessments.map((a) => (a.id === editingH.id ? tempItem : a))
                    : [...assessments, tempItem];
                  const previewText = buildCompetencyDescription(merged, {}, 85, subject.name);
                  if (!previewText) return null;
                  return (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-950 space-y-1">
                      <div className="font-semibold text-[#0D6EFD] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        Pratinjau Capaian Pembelajaran Otomatis
                      </div>
                      <p className="leading-relaxed max-h-32 overflow-y-auto pr-1">{previewText}</p>
                    </div>
                  );
                })()}
              </div>
              <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setHModalOpen(false)}
                  className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer"
                >
                  {editingH ? 'Simpan Perubahan' : 'Tambahkan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete H Confirmation Dialog */}
      {confirmDeleteH && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div role="dialog" aria-modal="true" className="bg-white border border-slate-200 rounded-md w-full max-w-md p-5 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Hapus {confirmDeleteH.code}?
            </h3>
            <p className="text-sm text-slate-600">
              Seluruh nilai siswa yang tersimpan pada <strong>{confirmDeleteH.code} ({confirmDeleteH.topic})</strong> akan ikut dihapus.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteH(null)}
                className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteH}
                className="px-4 py-2 text-sm font-medium bg-red-600 text-white rounded hover:bg-red-700 cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Excel Grade Import Preview & Overwrite Confirmation Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau Import Nilai Excel"
            className="bg-white border border-slate-200 rounded-md w-full max-w-5xl max-h-[90vh] flex flex-col shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Pratinjau Import Nilai Excel — {subject.name} ({classRoom?.name})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Periksa kecocokan NIS/NISN, validasi nilai, dan konflik data sebelum menyimpan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                aria-label="Tutup pratinjau impor"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 space-y-4">
              {/* Summary Bar */}
              <div className="flex flex-wrap gap-3 text-xs">
                <span className="px-3 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                  Baris Valid: {importPreview.validCount}
                </span>
                <span className="px-3 py-1.5 rounded bg-red-50 border border-red-200 text-red-700 font-semibold">
                  Baris Gagal / Error: {importPreview.errorCount}
                </span>
                <span className="px-3 py-1.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                  Akan Menimpa Nilai Lama: {importPreview.conflictCount}
                </span>
              </div>

              {importPreview.globalErrors.length > 0 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800 space-y-1">
                  {importPreview.globalErrors.map((err, i) => (
                    <div key={i} className="font-medium">{err}</div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                    <tr>
                      <th className="py-2 px-2 text-center">Baris</th>
                      <th className="py-2 px-2">NIS/NISN</th>
                      <th className="py-2 px-2 min-w-[160px]">Nama Siswa</th>
                      {importPreview.hNumbersFound.slice(0, 10).map((n) => (
                        <th key={n} className="py-2 px-1.5 text-center">H{n}</th>
                      ))}
                      <th className="py-2 px-2 text-center">PTS</th>
                      <th className="py-2 px-2 text-center">PAS</th>
                      <th className="py-2 px-2 text-center bg-blue-50 text-blue-900">Akhir</th>
                      <th className="py-2 px-2 min-w-[200px]">Status / Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {importPreview.rows.map((r) => (
                      <tr key={r.rowNumber} className={!r.isValid ? 'bg-red-50/60' : r.hasConflict ? 'bg-amber-50/50' : ''}>
                        <td className="py-2 px-2 text-center tabular-nums">{r.rowNumber}</td>
                        <td className="py-2 px-2 tabular-nums whitespace-nowrap">{r.nisNisnDisplay}</td>
                        <td className="py-2 px-2 font-medium text-slate-900">{r.studentName}</td>
                        {importPreview.hNumbersFound.slice(0, 10).map((n) => (
                          <td key={n} className="py-2 px-1.5 text-center tabular-nums">
                            {r.hScores[n] !== null && r.hScores[n] !== undefined ? r.hScores[n] : '-'}
                          </td>
                        ))}
                        <td className="py-2 px-2 text-center tabular-nums">{r.ptsScore ?? '-'}</td>
                        <td className="py-2 px-2 text-center tabular-nums">{r.sasScore ?? '-'}</td>
                        <td className="py-2 px-2 text-center font-bold tabular-nums bg-blue-50/40">
                          {r.previewFinalScore ?? '-'}
                        </td>
                        <td className="py-2 px-2">
                          {!r.isValid ? (
                            <div className="text-red-700 font-medium">{r.errors.join(' ')}</div>
                          ) : r.hasConflict ? (
                            <div className="text-amber-800">
                              Menimpa: {r.conflictFields.slice(0, 4).join(', ')}
                              {r.conflictFields.length > 4 ? ', dst.' : ''}
                            </div>
                          ) : (
                            <span className="text-emerald-700 font-medium">Siap disimpan</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {importPreview.conflictCount > 0 && (
                <label className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-300 rounded text-xs text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importConfirmOverwrite}
                    onChange={(e) => setImportConfirmOverwrite(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 mt-0.5 shrink-0"
                  />
                  <span>
                    <strong>Konfirmasi Penimpaan:</strong> Saya mengerti dan setuju menimpa nilai siswa yang sudah ada ({importPreview.conflictCount} siswa) dengan data dari file Excel ini.
                  </span>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  importing ||
                  Boolean(importPreview.metadataMismatch) ||
                  importPreview.validCount === 0 ||
                  (importPreview.conflictCount > 0 && !importConfirmOverwrite)
                }
                onClick={handleConfirmImportExcel}
                className="px-4 py-2 text-xs font-semibold bg-[#0E7C3A] hover:bg-[#0B6630] disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded cursor-pointer"
              >
                {importing ? 'Menyimpan...' : `Simpan Hasil Impor (${importPreview.validCount} Baris)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
