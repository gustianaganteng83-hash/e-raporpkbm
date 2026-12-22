import type {
  AssessmentWeight,
  SasScore,
  Student,
  SubmissionStatus,
  SummativeAssessment,
  SummativeScore,
} from '../types';

export interface WeightValidationResult {
  valid: boolean;
  message?: string;
}

export function validateWeights(summativeWeight: number, sasWeight: number): WeightValidationResult {
  if (!Number.isFinite(summativeWeight) || !Number.isFinite(sasWeight)) {
    return { valid: false, message: 'Bobot harus berupa angka yang valid.' };
  }
  if (summativeWeight < 0 || sasWeight < 0) {
    return { valid: false, message: 'Bobot tidak boleh bernilai negatif.' };
  }
  if (summativeWeight > 100 || sasWeight > 100) {
    return { valid: false, message: 'Nilai masing-masing bobot tidak boleh melebihi 100%.' };
  }
  const total = Math.round((summativeWeight + sasWeight) * 100) / 100;
  if (Math.abs(total - 100) > 0.001) {
    return { valid: false, message: `Total bobot harus 100% (saat ini ${total}%).` };
  }
  return { valid: true };
}

export function validateScoreValue(raw: string | number | null | undefined): {
  valid: boolean;
  value: number | null;
  message?: string;
} {
  if (raw === null || raw === undefined || raw === '') {
    return { valid: true, value: null };
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.'));
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, message: 'Nilai harus berupa angka.' };
  }
  if (num < 0 || num > 100) {
    return { valid: false, value: null, message: 'Nilai harus berada pada rentang 0 - 100.' };
  }
  return { valid: true, value: Math.round(num * 100) / 100 };
}

export function getNextHNumber(assessments: SummativeAssessment[]): number {
  if (assessments.length === 0) return 1;
  return Math.max(...assessments.map((a) => a.hNumber || 0)) + 1;
}

export function buildSummativeScoreId(assessmentId: string, studentId: string): string {
  return `${assessmentId}__${studentId}`;
}

export function buildSasScoreId(
  subjectId: string,
  classId: string,
  semesterId: string,
  studentId: string
): string {
  return `${subjectId}__${classId}__${semesterId}__${studentId}`;
}

export function buildSubmissionId(subjectId: string, classId: string, semesterId: string): string {
  return `${subjectId}__${classId}__${semesterId}`;
}

export function calculateSummativeAverage(
  assessmentIds: string[],
  studentId: string,
  scores: SummativeScore[]
): { average: number | null; filledCount: number; totalCount: number } {
  const idSet = new Set(assessmentIds);
  const validScores: number[] = [];
  for (const s of scores) {
    if (s.studentId === studentId && idSet.has(s.assessmentId) && s.score !== null && Number.isFinite(s.score)) {
      validScores.push(s.score);
    }
  }
  if (validScores.length === 0) {
    return { average: null, filledCount: 0, totalCount: assessmentIds.length };
  }
  const sum = validScores.reduce((acc, v) => acc + v, 0);
  const avg = Math.round((sum / validScores.length) * 100) / 100;
  return { average: avg, filledCount: validScores.length, totalCount: assessmentIds.length };
}

export function calculateFinalScore(
  summativeAvg: number | null,
  sasScore: number | null,
  summativeWeight: number,
  sasWeight: number
): number | null {
  const hasSum = summativeAvg !== null && Number.isFinite(summativeAvg);
  const hasSas = sasScore !== null && Number.isFinite(sasScore);
  if (!hasSum && !hasSas) return null;

  const wSum = summativeWeight;
  const wSas = sasWeight;

  // If both are present, use exact weighted average
  if (hasSum && hasSas) {
    return Math.round(((summativeAvg * wSum + sasScore * wSas) / 100));
  }
  // If one component has 0 weight, return the other directly
  if (hasSum && wSas === 0) return Math.round(summativeAvg);
  if (hasSas && wSum === 0) return Math.round(sasScore);

  // If one is missing while weighted > 0, return null so final score stays strictly accurate until completed
  return null;
}

export interface StudentGradeSummary {
  studentId: string;
  studentName: string;
  nis: string;
  nisn: string;
  hScores: Record<string, number | null>;
  summativeAverage: number | null;
  summativeFilledCount: number;
  summativeTotalCount: number;
  sasScore: number | null;
  sasNote: string;
  sasDescription: string;
  finalScore: number | null;
  predicate: string;
  isComplete: boolean;
}

export function getPredicate(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return '-';
  if (score >= 90) return 'Sangat Baik';
  if (score >= 80) return 'Baik';
  if (score >= 70) return 'Cukup Baik';
  return 'Perlu Bimbingan';
}

export function buildCompetencyDescription(
  assessments: SummativeAssessment[],
  studentScoreMap: Record<string, number | null>,
  finalScore: number | null,
  subjectName?: string
): string {
  const sortedAssessments = assessments
    .slice()
    .sort((a, b) => a.hNumber - b.hNumber);

  const materials = sortedAssessments
    .map((a) => {
      const topic = (a.topic || a.title || '').trim();
      const desc = (a.description || '').trim();
      if (!topic && !desc) return null;
      return {
        id: a.id,
        topic: topic || desc,
        detail: desc && topic && desc.toLowerCase() !== topic.toLowerCase() ? `${topic} (${desc})` : (topic || desc),
        score: studentScoreMap[a.id] ?? null,
      };
    })
    .filter((m): m is { id: string; topic: string; detail: string; score: number | null } => m !== null);

  // Never fabricate learning outcomes when teacher hasn't entered any material/topic
  if (materials.length === 0) return '';

  const cleanSubject = (subjectName || '').trim();
  const subjectClause = cleanSubject ? `pada mata pelajaran ${cleanSubject} ` : '';
  const joinedTopics = materials.map((m) => m.topic).join(', ');
  const joinedDetails = materials.map((m) => m.detail).join('; ');

  if (finalScore === null) {
    return `Sedang mempelajari materi ${subjectClause}yang meliputi ${joinedTopics}.`;
  }

  let levelPhrase = 'cukup baik';
  if (finalScore >= 90) levelPhrase = 'sangat baik';
  else if (finalScore >= 80) levelPhrase = 'baik';
  else if (finalScore >= 70) levelPhrase = 'cukup baik';
  else levelPhrase = 'yang perlu ditingkatkan';

  const scored = materials.filter((item) => item.score !== null) as {
    id: string;
    topic: string;
    detail: string;
    score: number;
  }[];

  if (scored.length >= 2) {
    const byScore = scored.slice().sort((a, b) => b.score - a.score);
    const best = byScore[0];
    const lowest = byScore[byScore.length - 1];
    if (best.topic !== lowest.topic && best.score - lowest.score >= 8) {
      return `Menunjukkan penguasaan yang ${levelPhrase} ${subjectClause}terutama dalam materi ${best.detail}, serta perlu terus memantapkan pemahaman pada materi ${lowest.topic}.`;
    }
  }

  return `Menunjukkan penguasaan yang ${levelPhrase} ${subjectClause}dalam materi ${joinedDetails}.`;
}

export function buildSummativeNote(
  assessment: Pick<SummativeAssessment, 'topic' | 'title' | 'description'> | null | undefined,
  score: number | null
): string {
  if (!assessment || score === null || !Number.isFinite(score)) return '';

  const topic = (assessment.topic || '').trim().replace(/\.+$/, '').trim();
  const title = (assessment.title || '').trim().replace(/\.+$/, '').trim();
  const desc = (assessment.description || '').trim().replace(/\.+$/, '').trim();
  const primary = topic || title;

  // Never fabricate material text when teacher hasn't entered any material/description
  if (!primary && !desc) return '';

  const material =
    primary && desc && desc.toLowerCase() !== primary.toLowerCase()
      ? `${primary} (${desc})`
      : primary || desc;

  if (score >= 90) return `Sangat baik dalam ${material}.`;
  if (score >= 80) return `Baik dalam ${material}.`;
  if (score >= 70) return `Cukup baik dalam ${material}.`;
  return `Perlu bimbingan dalam ${material}.`;
}

export function computeSubjectGradeSummaries(params: {
  students: Student[];
  assessments: SummativeAssessment[];
  summativeScores: SummativeScore[];
  sasScores: SasScore[];
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
  subjectId: string;
  classId: string;
  semesterId: string;
}): StudentGradeSummary[] {
  const { students, assessments, summativeScores, sasScores, weight, subjectId, classId, semesterId } = params;
  const sortedAssessments = assessments
    .filter((a) => a.subjectId === subjectId && a.classId === classId && a.semesterId === semesterId)
    .sort((a, b) => a.hNumber - b.hNumber);
  const assessmentIds = sortedAssessments.map((a) => a.id);

  return students
    .filter((st) => st.classId === classId && st.isActive)
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'))
    .map((student) => {
      const hScores: Record<string, number | null> = {};
      for (const a of sortedAssessments) {
        const match = summativeScores.find(
          (sc) => sc.assessmentId === a.id && sc.studentId === student.id && sc.subjectId === subjectId
        );
        hScores[a.id] = match ? match.score : null;
      }

      const avgRes = calculateSummativeAverage(assessmentIds, student.id, summativeScores);
      const sasMatch = sasScores.find(
        (sc) =>
          sc.subjectId === subjectId &&
          sc.classId === classId &&
          sc.semesterId === semesterId &&
          sc.studentId === student.id
      );
      const sasVal = sasMatch ? sasMatch.score : null;
      const finalScore = calculateFinalScore(
        avgRes.average,
        sasVal,
        weight.summativeWeight,
        weight.sasWeight
      );

      const needSum = weight.summativeWeight > 0;
      const needSas = weight.sasWeight > 0;
      const sumComplete = !needSum || (sortedAssessments.length > 0 && avgRes.filledCount === sortedAssessments.length);
      const sasComplete = !needSas || sasVal !== null;

      return {
        studentId: student.id,
        studentName: student.fullName,
        nis: student.nis,
        nisn: student.nisn,
        hScores,
        summativeAverage: avgRes.average,
        summativeFilledCount: avgRes.filledCount,
        summativeTotalCount: avgRes.totalCount,
        sasScore: sasVal,
        sasNote: sasMatch?.note || '',
        sasDescription:
          sasMatch?.description?.trim() ||
          buildCompetencyDescription(sortedAssessments, hScores, finalScore),
        finalScore,
        predicate: getPredicate(finalScore),
        isComplete: sumComplete && sasComplete && finalScore !== null,
      };
    });
}

export interface SubmissionReadiness {
  totalStudents: number;
  completeStudents: number;
  missingCount: number;
  assessmentCount: number;
  hasAssessments: boolean;
  canSubmit: boolean;
  reasons: string[];
  computedStatus: SubmissionStatus;
}

export function evaluateSubmissionReadiness(params: {
  summaries: StudentGradeSummary[];
  assessmentCount: number;
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
  requireAllScoresBeforeSubmit: boolean;
  currentStatus?: SubmissionStatus;
}): SubmissionReadiness {
  const { summaries, assessmentCount, weight, requireAllScoresBeforeSubmit, currentStatus } = params;
  const reasons: string[] = [];

  const weightCheck = validateWeights(weight.summativeWeight, weight.sasWeight);
  if (!weightCheck.valid && weightCheck.message) {
    reasons.push(weightCheck.message);
  }

  if (summaries.length === 0) {
    reasons.push('Belum ada siswa aktif pada kelas ini.');
  }

  if (weight.summativeWeight > 0 && assessmentCount === 0) {
    reasons.push('Minimal harus ada 1 penilaian Sumatif (H1).');
  }

  const incompleteStudents = summaries.filter((s) => !s.isComplete);
  if (requireAllScoresBeforeSubmit && incompleteStudents.length > 0) {
    const names = incompleteStudents
      .slice(0, 3)
      .map((s) => s.studentName)
      .join(', ');
    reasons.push(
      `Masih ada ${incompleteStudents.length} siswa yang nilainya belum lengkap${names ? ` (${names}${incompleteStudents.length > 3 ? ', dst.' : ''})` : ''}.`
    );
  }

  const canSubmit = reasons.length === 0;
  let computedStatus: SubmissionStatus = currentStatus || 'belum_lengkap';
  if (currentStatus !== 'sudah_dikirim' && currentStatus !== 'diverifikasi' && currentStatus !== 'perlu_diperbaiki') {
    computedStatus = canSubmit ? 'siap_dikirim' : 'belum_lengkap';
  }

  return {
    totalStudents: summaries.length,
    completeStudents: summaries.length - incompleteStudents.length,
    missingCount: incompleteStudents.length,
    assessmentCount,
    hasAssessments: assessmentCount > 0,
    canSubmit,
    reasons,
    computedStatus,
  };
}

export const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, string> = {
  belum_lengkap: 'Belum lengkap',
  siap_dikirim: 'Siap dikirim',
  sudah_dikirim: 'Sudah dikirim',
  perlu_diperbaiki: 'Perlu diperbaiki',
  diverifikasi: 'Sudah diverifikasi',
};

const INDO_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export function formatIndonesianDate(isoDate?: string): string {
  if (!isoDate) return '-';
  // Already formatted Indonesian text
  if (/[a-zA-Z]/.test(isoDate)) return isoDate;
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  if (Number.isNaN(day) || monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${day} ${INDO_MONTHS[monthIdx]} ${year}`;
}

export function formatBirthInfo(place?: string, date?: string): string {
  const cleanPlace = (place || '').trim().toUpperCase();
  const cleanDate = date ? formatIndonesianDate(date) : '';
  if (cleanPlace && cleanDate && cleanDate !== '-') return `${cleanPlace}, ${cleanDate}`;
  return cleanPlace || (cleanDate !== '-' ? cleanDate : '-');
}
