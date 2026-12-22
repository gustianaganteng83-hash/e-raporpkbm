import type {
  ClassRoom,
  ERaporDatabase,
  SafeUser,
  Subject,
  TeacherAssignment,
  UserAccount,
} from '../types';

export const ACCESS_DENIED_MESSAGE =
  'AKSES DITOLAK! Anda tidak memiliki izin untuk mengakses kelas ini.';

type MinimalUser = Pick<
  UserAccount | SafeUser,
  'id' | 'role' | 'homeroomClassId' | 'assignedClassIds'
>;

export function getAllowedClassIdsForUser(
  user: MinimalUser | null | undefined,
  classes: ClassRoom[] = [],
  subjects: Subject[] = [],
  teacherAssignments: TeacherAssignment[] = []
): Set<string> | null {
  if (!user) return new Set<string>();
  if (user.role === 'operator') return null; // null means unrestricted access

  const allowed = new Set<string>();
  if (user.homeroomClassId) {
    allowed.add(user.homeroomClassId);
  }
  if (Array.isArray(user.assignedClassIds)) {
    for (const cid of user.assignedClassIds) {
      if (cid) allowed.add(cid);
    }
  }
  for (const cls of classes) {
    if (cls.homeroomTeacherId === user.id && cls.id) {
      allowed.add(cls.id);
    }
  }
  for (const subj of subjects) {
    if (subj.teacherId === user.id && subj.classId) {
      allowed.add(subj.classId);
    }
  }
  for (const ta of teacherAssignments) {
    if (ta.teacherId === user.id && ta.classId) {
      allowed.add(ta.classId);
    }
  }
  return allowed;
}

export function getAllowedSubjectIdsForUser(
  user: MinimalUser | null | undefined,
  classes: ClassRoom[] = [],
  subjects: Subject[] = [],
  teacherAssignments: TeacherAssignment[] = []
): Set<string> | null {
  if (!user) return new Set<string>();
  if (user.role === 'operator') return null;

  const allowedClasses = getAllowedClassIdsForUser(user, classes, subjects, teacherAssignments);
  const allowedSubjects = new Set<string>();
  for (const subj of subjects) {
    if (
      subj.teacherId === user.id ||
      (allowedClasses && allowedClasses.has(subj.classId)) ||
      teacherAssignments.some((ta) => ta.teacherId === user.id && ta.subjectId === subj.id)
    ) {
      allowedSubjects.add(subj.id);
    }
  }
  return allowedSubjects;
}

export function canUserAccessClass(
  user: MinimalUser | null | undefined,
  classId: string | undefined | null,
  classes: ClassRoom[] = [],
  subjects: Subject[] = [],
  teacherAssignments: TeacherAssignment[] = []
): boolean {
  if (!user) return false;
  if (user.role === 'operator') return true;
  if (!classId) return false;
  const allowed = getAllowedClassIdsForUser(user, classes, subjects, teacherAssignments);
  return allowed ? allowed.has(classId) : true;
}

export function canUserAccessSubject(
  user: MinimalUser | null | undefined,
  subject: Pick<Subject, 'id' | 'classId' | 'teacherId'> | null | undefined,
  classes: ClassRoom[] = [],
  subjects: Subject[] = [],
  teacherAssignments: TeacherAssignment[] = []
): boolean {
  if (!user || !subject) return false;
  if (user.role === 'operator') return true;
  const allowedClasses = getAllowedClassIdsForUser(user, classes, subjects, teacherAssignments);
  if (allowedClasses?.has(subject.classId)) return true;
  if (subject.teacherId === user.id) return true;
  return teacherAssignments.some((ta) => ta.teacherId === user.id && ta.subjectId === subject.id);
}

export function getAuthorizedClasses(
  user: MinimalUser,
  classes: ClassRoom[],
  subjects: Subject[],
  teacherAssignments: TeacherAssignment[]
): ClassRoom[] {
  const allowed = getAllowedClassIdsForUser(user, classes, subjects, teacherAssignments);
  if (allowed === null) return classes;
  return classes.filter((c) => allowed.has(c.id));
}

export function filterDatabaseForUser(
  rawDb: Record<string, any>,
  user: MinimalUser
): Record<string, any> {
  const safeUsers = Array.isArray(rawDb.users)
    ? rawDb.users.map(({ passwordHash: _h, passwordSalt: _s, hashAlgo: _a, ...rest }: any) => rest)
    : [];

  if (user.role === 'operator') {
    return { ...rawDb, users: safeUsers };
  }

  const allClasses: ClassRoom[] = Array.isArray(rawDb.classes) ? rawDb.classes : [];
  const allSubjects: Subject[] = Array.isArray(rawDb.subjects) ? rawDb.subjects : [];
  const allAssignments: TeacherAssignment[] = Array.isArray(rawDb.teacher_assignments)
    ? rawDb.teacher_assignments
    : [];

  const allowedClasses = getAllowedClassIdsForUser(user, allClasses, allSubjects, allAssignments)!;
  const allowedSubjects = getAllowedSubjectIdsForUser(user, allClasses, allSubjects, allAssignments)!;

  const byClass = (arr: any[]) =>
    Array.isArray(arr) ? arr.filter((item) => item && allowedClasses.has(String(item.classId || ''))) : [];

  const filteredStudents = byClass(rawDb.students);
  const allowedStudentIds = new Set<string>(filteredStudents.map((s: any) => String(s.id)));

  // Keep only self profile (+ minimal non-PII name/nip of homeroom teachers for assigned classes so report cards print cleanly)
  const homeroomIds = new Set(
    allClasses
      .filter((c) => allowedClasses.has(c.id) && c.homeroomTeacherId)
      .map((c) => c.homeroomTeacherId)
  );
  const scopedUsers = safeUsers
    .filter((u: any) => u.id === user.id || homeroomIds.has(u.id))
    .map((u: any) =>
      u.id === user.id
        ? u
        : {
            id: u.id,
            username: '',
            fullName: u.fullName,
            nip: u.nip || '-',
            role: u.role,
            isActive: u.isActive,
            phone: '',
            homeroomClassId: u.homeroomClassId || '',
            createdAt: u.createdAt || '',
            updatedAt: u.updatedAt || '',
          }
    );

  return {
    ...rawDb,
    users: scopedUsers,
    classes: allClasses.filter((c) => allowedClasses.has(c.id)),
    subjects: allSubjects.filter((s) => allowedSubjects.has(s.id) && allowedClasses.has(s.classId)),
    teacher_assignments: allAssignments.filter(
      (ta) => ta.teacherId === user.id || allowedClasses.has(ta.classId)
    ),
    students: filteredStudents,
    assessment_weights: (Array.isArray(rawDb.assessment_weights) ? rawDb.assessment_weights : []).filter(
      (w: any) => allowedClasses.has(String(w.classId || ''))
    ),
    summative_assessments: (Array.isArray(rawDb.summative_assessments)
      ? rawDb.summative_assessments
      : []
    ).filter((a: any) => allowedClasses.has(String(a.classId || ''))),
    summative_scores: (Array.isArray(rawDb.summative_scores) ? rawDb.summative_scores : []).filter(
      (sc: any) => allowedClasses.has(String(sc.classId || '')) || allowedStudentIds.has(String(sc.studentId || ''))
    ),
    sas_scores: (Array.isArray(rawDb.sas_scores) ? rawDb.sas_scores : []).filter(
      (sc: any) => allowedClasses.has(String(sc.classId || '')) || allowedStudentIds.has(String(sc.studentId || ''))
    ),
    grade_submissions: (Array.isArray(rawDb.grade_submissions) ? rawDb.grade_submissions : []).filter(
      (g: any) => allowedClasses.has(String(g.classId || ''))
    ),
    attendance: byClass(rawDb.attendance),
    teacher_notes: byClass(rawDb.teacher_notes),
    achievements: byClass(rawDb.achievements),
    cocurricular: byClass(rawDb.cocurricular),
    extracurricular_members: byClass(rawDb.extracurricular_members),
    report_cards: byClass(rawDb.report_cards),
    activity_logs: (Array.isArray(rawDb.activity_logs) ? rawDb.activity_logs : []).filter(
      (log: any) => log.userId === user.id
    ),
  };
}

const CLASS_SCOPED_COLLECTIONS = new Set<string>([
  'students',
  'assessment_weights',
  'summative_assessments',
  'summative_scores',
  'sas_scores',
  'grade_submissions',
  'attendance',
  'teacher_notes',
  'achievements',
  'cocurricular',
  'extracurricular_members',
  'report_cards',
]);

export function validateAndMergeScopedWrite(
  existingDb: Record<string, any>,
  user: MinimalUser,
  collection: string,
  incoming: unknown
): { ok: true; value: unknown } | { ok: false; status: number; error: string } {
  if (collection === 'institution_settings') {
    if (user.role !== 'operator') {
      return {
        ok: false,
        status: 403,
        error: 'Hanya Operator yang memiliki izin mengubah pengaturan ini.',
      };
    }
    return { ok: true, value: incoming };
  }

  if (!Array.isArray(incoming)) {
    return { ok: false, status: 400, error: 'Format data tidak valid.' };
  }

  if (user.role === 'operator') {
    return { ok: true, value: incoming };
  }

  if (collection === 'activity_logs') {
    // Preserve other users' logs; allow appending/updating only own entries
    const existingLogs: any[] = Array.isArray(existingDb.activity_logs)
      ? existingDb.activity_logs
      : [];
    const othersLogs = existingLogs.filter((l) => l && l.userId !== user.id);
    const ownIncoming = incoming.filter((l: any) => l && l.userId === user.id);
    return {
      ok: true,
      value: [...ownIncoming, ...othersLogs]
        .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
        .slice(0, 120),
    };
  }

  if (!CLASS_SCOPED_COLLECTIONS.has(collection)) {
    return {
      ok: false,
      status: 403,
      error: 'Hanya Operator yang memiliki izin mengubah pengaturan ini.',
    };
  }

  const allClasses: ClassRoom[] = Array.isArray(existingDb.classes) ? existingDb.classes : [];
  const allSubjects: Subject[] = Array.isArray(existingDb.subjects) ? existingDb.subjects : [];
  const allAssignments: TeacherAssignment[] = Array.isArray(existingDb.teacher_assignments)
    ? existingDb.teacher_assignments
    : [];
  const allowedClasses = getAllowedClassIdsForUser(user, allClasses, allSubjects, allAssignments)!;
  const allowedSubjects = getAllowedSubjectIdsForUser(user, allClasses, allSubjects, allAssignments)!;

  // Reject any write containing a record belonging to an unauthorized class or subject
  for (const item of incoming as any[]) {
    if (!item || typeof item !== 'object') {
      return { ok: false, status: 400, error: 'Terdapat data tidak valid.' };
    }
    const itemClassId = String(item.classId || '');
    if (!itemClassId || !allowedClasses.has(itemClassId)) {
      return { ok: false, status: 403, error: ACCESS_DENIED_MESSAGE };
    }
    if (
      (collection === 'assessment_weights' ||
        collection === 'summative_assessments' ||
        collection === 'summative_scores' ||
        collection === 'sas_scores' ||
        collection === 'grade_submissions') &&
      item.subjectId &&
      !allowedSubjects.has(String(item.subjectId))
    ) {
      return { ok: false, status: 403, error: ACCESS_DENIED_MESSAGE };
    }
  }

  // Merge safely: NEVER wipe or touch records outside this teacher's allowed classes!
  const existingArr: any[] = Array.isArray(existingDb[collection]) ? existingDb[collection] : [];
  const preservedOthers = existingArr.filter(
    (item) => item && !allowedClasses.has(String(item.classId || ''))
  );
  return { ok: true, value: [...preservedOthers, ...(incoming as any[])] };
}

export function normalizeAssignedClassIds(
  assignedClassIds?: string[],
  homeroomClassId?: string
): string[] {
  const set = new Set<string>();
  if (Array.isArray(assignedClassIds)) {
    for (const cid of assignedClassIds) {
      const clean = String(cid || '').trim();
      if (clean) set.add(clean);
    }
  }
  const hr = String(homeroomClassId || '').trim();
  if (hr) set.add(hr);
  return Array.from(set);
}

export function castScopedDb<T extends ERaporDatabase>(db: Record<string, any>): T {
  return db as T;
}
