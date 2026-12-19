import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateFinalScore,
  calculateSummativeAverage,
  computeSubjectGradeSummaries,
  evaluateSubmissionReadiness,
  formatIndonesianDate,
  getNextHNumber,
  validateScoreValue,
  validateWeights,
} from './grading';
import type { SasScore, Student, SummativeAssessment, SummativeScore } from '../types';

test('validateWeights accepts sum of 100 and rejects invalid combinations', () => {
  assert.equal(validateWeights(60, 40).valid, true);
  assert.equal(validateWeights(70, 30).valid, true);
  assert.equal(validateWeights(100, 0).valid, true);
  assert.equal(validateWeights(50, 40).valid, false);
  assert.equal(validateWeights(-10, 110).valid, false);
  assert.equal(validateWeights(60, 60).valid, false);
});

test('validateScoreValue validates 0-100 range and empty inputs', () => {
  assert.deepEqual(validateScoreValue(''), { valid: true, value: null });
  assert.deepEqual(validateScoreValue('85.5'), { valid: true, value: 85.5 });
  assert.deepEqual(validateScoreValue('85,5'), { valid: true, value: 85.5 });
  assert.equal(validateScoreValue(-1).valid, false);
  assert.equal(validateScoreValue(101).valid, false);
  assert.equal(validateScoreValue('abc').valid, false);
});

test('supports unlimited H assessments and computes accurate average without mixing IDs', () => {
  const assessments: SummativeAssessment[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `h_subjA_${idx + 1}`,
    subjectId: 'subjA',
    classId: 'cls1',
    academicYearId: 'y1',
    semesterId: 's1',
    hNumber: idx + 1,
    code: `H${idx + 1}`,
    title: `Penilaian H${idx + 1}`,
    topic: `Bab ${idx + 1}`,
    description: '',
    date: '2026-10-01',
    createdAt: '2026-10-01T00:00:00Z',
  }));
  assert.equal(getNextHNumber(assessments), 9);

  const scores: SummativeScore[] = [
    ...assessments.map((a, i) => ({
      id: `${a.id}__stu1`,
      assessmentId: a.id,
      subjectId: 'subjA',
      classId: 'cls1',
      studentId: 'stu1',
      score: 70 + i * 2, // 70, 72, 74, 76, 78, 80, 82, 84 -> avg 77
      note: '',
      updatedAt: '',
    })),
    // Different subject score must NOT leak into subjA average
    {
      id: 'h_subjB_1__stu1',
      assessmentId: 'h_subjB_1',
      subjectId: 'subjB',
      classId: 'cls1',
      studentId: 'stu1',
      score: 100,
      note: '',
      updatedAt: '',
    },
  ];

  const avg = calculateSummativeAverage(
    assessments.map((a) => a.id),
    'stu1',
    scores
  );
  assert.equal(avg.average, 77);
  assert.equal(avg.filledCount, 8);
  assert.equal(avg.totalCount, 8);
});

test('calculateFinalScore updates accurately when weights change', () => {
  // 60/40
  assert.equal(calculateFinalScore(80, 90, 60, 40), 84);
  // 70/30
  assert.equal(calculateFinalScore(80, 90, 70, 30), 83);
  // 50/50
  assert.equal(calculateFinalScore(80, 90, 50, 50), 85);
  // Missing SAS while weighted > 0 returns null
  assert.equal(calculateFinalScore(80, null, 60, 40), null);
  // Zero SAS weight returns summative directly
  assert.equal(calculateFinalScore(82.4, null, 100, 0), 82);
});

test('evaluateSubmissionReadiness blocks submission if mandatory scores are empty', () => {
  const students: Student[] = [
    {
      id: 'stu1', nis: '001', nisn: '1001', fullName: 'Ahmad', gender: 'L',
      birthPlace: 'Tasikmalaya', birthDate: '2010-01-01', religion: 'Islam',
      familyStatus: 'Anak Kandung', childOrder: '1', address: 'Jl. A', phone: '',
      previousSchool: '', acceptedDate: '', fatherName: '', motherName: '',
      parentAddress: '', fatherJob: '', motherJob: '', guardianName: '',
      guardianJob: '', guardianAddress: '', classId: 'cls1', entryYear: '2026',
      photoUrl: '', isActive: true,
    },
  ];
  const assessments: SummativeAssessment[] = [
    {
      id: 'h1', subjectId: 's1', classId: 'cls1', academicYearId: 'y1', semesterId: 'sem1',
      hNumber: 1, code: 'H1', title: 'H1', topic: 'Bab 1 - Pengenalan', description: '',
      date: '2026-09-01', createdAt: '',
    },
  ];
  const sumScores: SummativeScore[] = [
    { id: 'h1__stu1', assessmentId: 'h1', subjectId: 's1', classId: 'cls1', studentId: 'stu1', score: 85, note: '', updatedAt: '' },
  ];
  const emptySas: SasScore[] = [];

  const incompleteSummaries = computeSubjectGradeSummaries({
    students,
    assessments,
    summativeScores: sumScores,
    sasScores: emptySas,
    weight: { summativeWeight: 60, sasWeight: 40 },
    subjectId: 's1',
    classId: 'cls1',
    semesterId: 'sem1',
  });
  const blocked = evaluateSubmissionReadiness({
    summaries: incompleteSummaries,
    assessmentCount: 1,
    weight: { summativeWeight: 60, sasWeight: 40 },
    requireAllScoresBeforeSubmit: true,
  });
  assert.equal(blocked.canSubmit, false);
  assert.equal(blocked.computedStatus, 'belum_lengkap');

  const completeSas: SasScore[] = [
    {
      id: 's1__cls1__sem1__stu1', subjectId: 's1', classId: 'cls1', academicYearId: 'y1',
      semesterId: 'sem1', studentId: 'stu1', score: 90, note: '', description: '', updatedAt: '',
    },
  ];
  const completeSummaries = computeSubjectGradeSummaries({
    students,
    assessments,
    summativeScores: sumScores,
    sasScores: completeSas,
    weight: { summativeWeight: 60, sasWeight: 40 },
    subjectId: 's1',
    classId: 'cls1',
    semesterId: 'sem1',
  });
  assert.equal(completeSummaries[0].finalScore, 87);
  const ready = evaluateSubmissionReadiness({
    summaries: completeSummaries,
    assessmentCount: 1,
    weight: { summativeWeight: 60, sasWeight: 40 },
    requireAllScoresBeforeSubmit: true,
  });
  assert.equal(ready.canSubmit, true);
  assert.equal(ready.computedStatus, 'siap_dikirim');
});

test('formatIndonesianDate formats ISO date into formal report date', () => {
  assert.equal(formatIndonesianDate('2026-12-18'), '18 Desember 2026');
  assert.equal(formatIndonesianDate('2026-07-13'), '13 Juli 2026');
});
