"use server";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { ScholarshipGroupInfo, SavedScholarshipRecord } from "./_components/types";
import { formatMonthKeyToLabel, getCurrentMonthKey } from "./_lib/scholarship-calculator";

const SCHOLARSHIP_AUDIT_KEY = "scholarship_last_editor_v1";

type ScholarshipAuditEntry = {
  name: string;
  updatedAt: string;
};

async function readScholarshipAuditMap(): Promise<Record<string, ScholarshipAuditEntry>> {
  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: SCHOLARSHIP_AUDIT_KEY },
    });
    if (!setting?.value) return {};
    const parsed = JSON.parse(setting.value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function setScholarshipAuditEntry(
  groupId: string,
  month: string,
  entry: ScholarshipAuditEntry
) {
  try {
    const map = await readScholarshipAuditMap();
    map[`${groupId}_${month}`] = entry;
    await prisma.systemSetting.upsert({
      where: { key: SCHOLARSHIP_AUDIT_KEY },
      update: { value: JSON.stringify(map) },
      create: { key: SCHOLARSHIP_AUDIT_KEY, value: JSON.stringify(map) },
    });
  } catch (err) {
    console.error("Failed to save scholarship audit entry:", err);
  }
}

export async function getScholarshipDataAction(groupIdParam?: string, monthParam?: string) {
  const session = await auth();
  if (!session?.user) {
    throw new Error("Не авторизован");
  }

  // Strict role check: students NEVER have access
  if (session.user.role === "STUDENT") {
    throw new Error("У студентов нет доступа к формированию стипендии");
  }

  const isTeacher = session.user.role === "TEACHER";
  const teacherId = session.user.id;

  // Teachers can only view groups they curate, class-teach, assist as additional teacher, or teach
  const groupWhereFilter = isTeacher
    ? {
        OR: [
          { curatorId: teacherId },
          { classTeacherId: teacherId },
          { additionalTeachers: { some: { teacherId } } },
          { groupSubjects: { some: { teacherId } } },
        ],
      }
    : {};

  // 1. Fetch allowed groups with students and subjects (1 single optimized query)
  const hasRollNumberField =
    (prisma as any)._runtimeDataModel?.models?.User?.fields?.some(
      (f: any) => f.name === "rollNumber"
    ) ?? true;

  const groupsRaw = await prisma.group.findMany({
    where: groupWhereFilter,
    include: {
      specialty: { select: { name: true } },
      curator: {
        select: { id: true, name: true },
      },
      students: {
        include: {
          student: {
            select: {
              id: true,
              name: true,
              avatar: true,
              ...(hasRollNumberField ? { rollNumber: true } : {}),
            },
          },
        },
        orderBy: {
          student: { name: "asc" },
        },
      },
      groupSubjects: {
        select: {
          subject: { select: { name: true } },
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const groups: ScholarshipGroupInfo[] = groupsRaw.map((g) => ({
    id: g.id,
    name: g.name,
    course: g.course,
    specialtyName: g.specialty?.name || undefined,
    curatorName: g.curator?.name || undefined,
    students: g.students.map((gs) => ({
      id: gs.student.id,
      name: gs.student.name,
      avatar: gs.student.avatar,
      rollNumber: (gs.student as any).rollNumber || undefined,
    })),
    defaultSubjects: g.groupSubjects.map((gs) => gs.subject.name),
  }));

  const activeGroupId =
    groupIdParam && groups.some((g) => g.id === groupIdParam)
      ? groupIdParam
      : groups[0]?.id || "";

  const activeMonth = monthParam || getCurrentMonthKey();

  // 2. Fetch saved record if exists (1 single query by unique compound index)
  let savedRecord: SavedScholarshipRecord | null = null;
  if (activeGroupId && activeMonth && prisma.scholarshipRecord) {
    const found = await prisma.scholarshipRecord.findUnique({
      where: {
        groupId_month: {
          groupId: activeGroupId,
          month: activeMonth,
        },
      },
    });

    if (found) {
      const auditMap = await readScholarshipAuditMap();
      const audit = auditMap[`${activeGroupId}_${activeMonth}`];
      savedRecord = {
        id: found.id,
        groupId: found.groupId,
        month: found.month,
        monthLabel: found.monthLabel,
        subjects: Array.isArray(found.subjects) ? (found.subjects as string[]) : [],
        gradesData: (found.gradesData as any) || {},
        updatedAt: found.updatedAt.toISOString(),
        lastEditedByName: audit?.name || null,
      };
    }
  }

  return {
    groups,
    activeGroupId,
    activeMonth,
    savedRecord,
  };
}

export async function saveScholarshipRecordAction(data: {
  groupId: string;
  month: string;
  monthLabel?: string;
  subjects: string[];
  gradesData: Record<string, any>;
  rollNumbers?: Record<string, string>;
  expectedUpdatedAt?: string | null;
}) {
  const session = await auth();
  if (!session?.user || session.user.role === "STUDENT") {
    throw new Error("У студентов нет доступа к редактированию стипендии");
  }

  // Teacher permission check: can only edit own groups
  if (session.user.role === "TEACHER") {
    const isTeacherGroup = await prisma.group.findFirst({
      where: {
        id: data.groupId,
        OR: [
          { curatorId: session.user.id },
          { classTeacherId: session.user.id },
          { additionalTeachers: { some: { teacherId: session.user.id } } },
          { groupSubjects: { some: { teacherId: session.user.id } } },
        ],
      },
      select: { id: true },
    });
    if (!isTeacherGroup) {
      throw new Error("Вы можете редактировать ведомость только для своей группы");
    }
  }

  // Optimistic concurrency check: prevent overwriting newer changes from another user
  const existingRecord = await prisma.scholarshipRecord.findUnique({
    where: {
      groupId_month: {
        groupId: data.groupId,
        month: data.month,
      },
    },
    select: { updatedAt: true },
  });

  if (existingRecord) {
    const serverTs = existingRecord.updatedAt.getTime();
    const expectedTs = data.expectedUpdatedAt
      ? new Date(data.expectedUpdatedAt).getTime()
      : 0;
    if (!data.expectedUpdatedAt || serverTs > expectedTs + 500) {
      const auditMap = await readScholarshipAuditMap();
      const lastEditor = auditMap[`${data.groupId}_${data.month}`]?.name;
      return {
        success: false,
        conflict: true,
        error: lastEditor
          ? `Ведомость уже обновил(а) ${lastEditor}. Нажмите «Обновить», чтобы загрузить актуальные оценки.`
          : "Ведомость была изменена другим пользователем. Нажмите «Обновить», чтобы загрузить актуальные оценки.",
      };
    }
  }

  const monthLabel = data.monthLabel || formatMonthKeyToLabel(data.month);

  // Guarantee that roll numbers in gradesData always match the official User.rollNumber from DB
  const sanitizedGradesData = { ...data.gradesData };
  const studentIds = Object.keys(sanitizedGradesData);
  if (studentIds.length > 0) {
    const students = await prisma.user.findMany({
      where: { id: { in: studentIds } },
      select: { id: true, rollNumber: true },
    });
    const userRollMap = new Map(students.map((s) => [s.id, s.rollNumber]));

    for (const [stId, val] of Object.entries(sanitizedGradesData)) {
      const official = userRollMap.get(stId);
      if (official && val && typeof val === "object") {
        (val as any).rollNumber = official;
      }
    }
  }

  // 1. Single instant upsert query to database (1 query)
  const upserted = await prisma.scholarshipRecord.upsert({
    where: {
      groupId_month: {
        groupId: data.groupId,
        month: data.month,
      },
    },
    update: {
      monthLabel,
      subjects: data.subjects,
      gradesData: sanitizedGradesData,
    },
    create: {
      groupId: data.groupId,
      month: data.month,
      monthLabel,
      subjects: data.subjects,
      gradesData: sanitizedGradesData,
    },
  });

  const editorName = session.user.name || "Преподаватель";
  await setScholarshipAuditEntry(data.groupId, data.month, {
    name: editorName,
    updatedAt: upserted.updatedAt.toISOString(),
  });

  revalidatePath("/dashboard/scholarship");

  return {
    success: true,
    conflict: false,
    record: {
      id: upserted.id,
      groupId: upserted.groupId,
      month: upserted.month,
      monthLabel: upserted.monthLabel,
      subjects: Array.isArray(upserted.subjects) ? (upserted.subjects as string[]) : [],
      gradesData: upserted.gradesData,
      updatedAt: upserted.updatedAt.toISOString(),
      lastEditedByName: editorName,
    },
  };
}

/**
 * Permanently update a single student's roll number in their User record
 */
export async function updateStudentRollNumberAction(studentId: string, rollNumber: string) {
  const session = await auth();
  if (!session?.user || session.user.role === "STUDENT") {
    throw new Error("Недостаточно прав");
  }

  const hasRollNumber =
    (prisma as any)._runtimeDataModel?.models?.User?.fields?.some(
      (f: any) => f.name === "rollNumber"
    ) ?? true;

  if (hasRollNumber) {
    await prisma.user.update({
      where: { id: studentId },
      data: { rollNumber: rollNumber.trim() },
    });
  }

  revalidatePath("/dashboard/scholarship");
  return { success: true };
}

function percentToFiveScale(pct: number): number {
  if (pct >= 85) return 5;
  if (pct >= 70) return 4;
  if (pct >= 50) return 3;
  return 2;
}

/**
 * Collect graded assignments and test submissions for the group & month
 * and return them as 2..5 grade strings per student/subject without overwriting DB.
 */
export async function syncScholarshipGradesFromLmsAction(
  groupId: string,
  month: string
) {
  const session = await auth();
  if (!session?.user || session.user.role === "STUDENT") {
    return { success: false, error: "Недостаточно прав" };
  }

  if (session.user.role === "TEACHER") {
    const isTeacherGroup = await prisma.group.findFirst({
      where: {
        id: groupId,
        OR: [
          { curatorId: session.user.id },
          { classTeacherId: session.user.id },
          { additionalTeachers: { some: { teacherId: session.user.id } } },
          { groupSubjects: { some: { teacherId: session.user.id } } },
        ],
      },
      select: { id: true },
    });
    if (!isTeacherGroup) {
      return { success: false, error: "Нет доступа к этой группе" };
    }
  }

  const [yearStr, monthStr] = month.split("-");
  const year = parseInt(yearStr, 10);
  const monthIdx = parseInt(monthStr, 10) - 1;
  if (Number.isNaN(year) || Number.isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return { success: false, error: "Некорректный формат месяца" };
  }

  const monthStart = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0));
  const monthEnd = new Date(Date.UTC(year, monthIdx + 1, 1, 0, 0, 0));

  const [assignmentSubs, testSubs] = await Promise.all([
    prisma.assignmentSubmission.findMany({
      where: {
        assignment: { groupSubject: { groupId } },
        grade: { not: null },
        OR: [
          { reviewedAt: { gte: monthStart, lt: monthEnd } },
          { reviewedAt: null, submittedAt: { gte: monthStart, lt: monthEnd } },
        ],
      },
      select: {
        studentId: true,
        grade: true,
        assignment: {
          select: {
            groupSubject: {
              select: { subject: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: { submittedAt: "asc" },
    }),
    prisma.testSubmission.findMany({
      where: {
        test: { groupSubject: { groupId } },
        submittedAt: { gte: monthStart, lt: monthEnd },
        maxScore: { gt: 0 },
      },
      select: {
        studentId: true,
        score: true,
        maxScore: true,
        test: {
          select: {
            groupSubject: {
              select: { subject: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: { submittedAt: "asc" },
    }),
  ]);

  const suggestedGrades: Record<string, Record<string, string>> = {};
  const subjectsSet = new Set<string>();
  let entriesCount = 0;

  const pushGrade = (studentId: string, subjectName: string, gradeNum: number) => {
    if (!suggestedGrades[studentId]) suggestedGrades[studentId] = {};
    const prev = suggestedGrades[studentId][subjectName] || "";
    suggestedGrades[studentId][subjectName] = `${prev}${gradeNum}`;
    subjectsSet.add(subjectName);
    entriesCount++;
  };

  for (const sub of assignmentSubs) {
    const subjName = sub.assignment?.groupSubject?.subject?.name;
    if (!subjName || sub.grade === null || sub.grade === undefined) continue;
    const raw = Number(sub.grade);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const fiveScale = raw <= 5 ? Math.max(2, Math.min(5, Math.round(raw))) : percentToFiveScale(raw);
    pushGrade(sub.studentId, subjName, fiveScale);
  }

  for (const sub of testSubs) {
    const subjName = sub.test?.groupSubject?.subject?.name;
    if (!subjName || sub.maxScore <= 0) continue;
    const pct = (sub.score / sub.maxScore) * 100;
    pushGrade(sub.studentId, subjName, percentToFiveScale(pct));
  }

  return {
    success: true,
    suggestedGrades,
    subjectsFound: Array.from(subjectsSet),
    entriesCount,
  };
}
