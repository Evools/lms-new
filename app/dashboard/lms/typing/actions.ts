"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

const TYPING_RECORDS_SETTING_KEY = "lms_typing_records_v1";
const TYPING_MIGRATED_KEY = "lms_typing_migrated_v1";

export type TypingLanguage = "RU" | "EN" | "CODE";
export type TypingMode =
  | "FREE"
  | "TIME_15"
  | "TIME_30"
  | "TIME_60"
  | "TIME_120"
  | "WORDS_25"
  | "WORDS_50";

export interface TypingAttemptItem {
  id: string;
  studentId: string;
  studentName: string;
  studentAvatar?: string | null;
  groupId: string;
  groupName: string;
  language: TypingLanguage;
  mode: TypingMode;
  cpm: number;
  wpm: number;
  accuracy: number;
  errorsCount: number;
  totalChars: number;
  durationSeconds: number;
  createdAt: string;
}

export interface StudentBestTypingRecord {
  cpm: number;
  wpm: number;
  accuracy: number;
  date: string;
}

export interface StudentTypingProfile {
  studentId: string;
  studentName: string;
  studentAvatar?: string | null;
  groupId: string;
  groupName: string;
  rollNumber?: string | null;
  bestRU?: StudentBestTypingRecord | null;
  bestEN?: StudentBestTypingRecord | null;
  bestCODE?: StudentBestTypingRecord | null;
  totalAttempts: number;
  lastAttemptAt?: string | null;
}

export interface TypingStorePayload {
  attempts: TypingAttemptItem[];
  studentProfiles: Record<string, StudentTypingProfile>;
}

function mapProfileToDTO(
  p: {
    studentId: string;
    groupId: string | null;
    groupName: string;
    totalAttempts: number;
    lastAttemptAt: Date | null;
    bestRuCpm: number | null;
    bestRuWpm: number | null;
    bestRuAccuracy: number | null;
    bestRuDate: Date | null;
    bestEnCpm: number | null;
    bestEnWpm: number | null;
    bestEnAccuracy: number | null;
    bestEnDate: Date | null;
    bestCodeCpm: number | null;
    bestCodeWpm: number | null;
    bestCodeAccuracy: number | null;
    bestCodeDate: Date | null;
    student?: {
      name: string | null;
      avatar: string | null;
      rollNumber: string | null;
    } | null;
  }
): StudentTypingProfile {
  return {
    studentId: p.studentId,
    studentName: p.student?.name || "Учащийся",
    studentAvatar: p.student?.avatar || null,
    groupId: p.groupId || "general",
    groupName: p.groupName,
    rollNumber: p.student?.rollNumber || null,
    bestRU: p.bestRuCpm
      ? {
          cpm: p.bestRuCpm,
          wpm: p.bestRuWpm ?? Math.round(p.bestRuCpm / 5),
          accuracy: p.bestRuAccuracy ?? 100,
          date: (p.bestRuDate || p.lastAttemptAt || new Date()).toISOString(),
        }
      : null,
    bestEN: p.bestEnCpm
      ? {
          cpm: p.bestEnCpm,
          wpm: p.bestEnWpm ?? Math.round(p.bestEnCpm / 5),
          accuracy: p.bestEnAccuracy ?? 100,
          date: (p.bestEnDate || p.lastAttemptAt || new Date()).toISOString(),
        }
      : null,
    bestCODE: p.bestCodeCpm
      ? {
          cpm: p.bestCodeCpm,
          wpm: p.bestCodeWpm ?? Math.round(p.bestCodeCpm / 5),
          accuracy: p.bestCodeAccuracy ?? 100,
          date: (p.bestCodeDate || p.lastAttemptAt || new Date()).toISOString(),
        }
      : null,
    totalAttempts: p.totalAttempts,
    lastAttemptAt: p.lastAttemptAt ? p.lastAttemptAt.toISOString() : null,
  };
}

let migrationPromise: Promise<void> | null = null;

async function ensureTypingMigrated(): Promise<void> {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    try {
      const migratedFlag = await prisma.systemSetting.findUnique({
        where: { key: TYPING_MIGRATED_KEY },
      });
      if (migratedFlag?.value === "true") return;

      const setting = await prisma.systemSetting.findUnique({
        where: { key: TYPING_RECORDS_SETTING_KEY },
      });

      if (setting?.value) {
        const parsed = JSON.parse(setting.value) as Partial<TypingStorePayload>;
        const profilesObj =
          parsed.studentProfiles && typeof parsed.studentProfiles === "object"
            ? parsed.studentProfiles
            : {};
        const attemptsArr = Array.isArray(parsed.attempts) ? parsed.attempts : [];

        const candidateStudentIds = Array.from(
          new Set([
            ...Object.keys(profilesObj),
            ...attemptsArr.map((a) => a.studentId).filter(Boolean),
          ])
        );

        if (candidateStudentIds.length > 0) {
          const existingUsers = await prisma.user.findMany({
            where: { id: { in: candidateStudentIds } },
            select: { id: true },
          });
          const validIds = new Set(existingUsers.map((u) => u.id));

          for (const [stId, prof] of Object.entries(profilesObj)) {
            if (!validIds.has(stId) || !prof) continue;
            await prisma.typingProfile.upsert({
              where: { studentId: stId },
              update: {},
              create: {
                studentId: stId,
                groupId: prof.groupId || null,
                groupName: prof.groupName || "Лицей",
                totalAttempts: Number(prof.totalAttempts) || 0,
                lastAttemptAt: prof.lastAttemptAt ? new Date(prof.lastAttemptAt) : null,
                bestRuCpm: prof.bestRU?.cpm ?? null,
                bestRuWpm: prof.bestRU?.wpm ?? null,
                bestRuAccuracy: prof.bestRU?.accuracy ?? null,
                bestRuDate: prof.bestRU?.date ? new Date(prof.bestRU.date) : null,
                bestEnCpm: prof.bestEN?.cpm ?? null,
                bestEnWpm: prof.bestEN?.wpm ?? null,
                bestEnAccuracy: prof.bestEN?.accuracy ?? null,
                bestEnDate: prof.bestEN?.date ? new Date(prof.bestEN.date) : null,
                bestCodeCpm: prof.bestCODE?.cpm ?? null,
                bestCodeWpm: prof.bestCODE?.wpm ?? null,
                bestCodeAccuracy: prof.bestCODE?.accuracy ?? null,
                bestCodeDate: prof.bestCODE?.date ? new Date(prof.bestCODE.date) : null,
              },
            });
          }

          const validAttempts = attemptsArr
            .filter((a) => a && validIds.has(a.studentId))
            .map((a) => ({
              studentId: a.studentId,
              groupId: a.groupId || null,
              groupName: a.groupName || "Лицей",
              language: a.language || "RU",
              mode: a.mode || "FREE",
              cpm: Math.round(Number(a.cpm) || 0),
              wpm: Math.round(Number(a.wpm) || 0),
              accuracy: Number(a.accuracy) || 0,
              errorsCount: Math.max(0, Math.round(Number(a.errorsCount) || 0)),
              totalChars: Math.max(0, Math.round(Number(a.totalChars) || 0)),
              durationSeconds: Math.max(1, Math.round(Number(a.durationSeconds) || 1)),
              createdAt: a.createdAt ? new Date(a.createdAt) : new Date(),
            }));

          if (validAttempts.length > 0) {
            await prisma.typingAttempt.createMany({
              data: validAttempts,
              skipDuplicates: true,
            });
          }
        }
      }

      await prisma.systemSetting.upsert({
        where: { key: TYPING_MIGRATED_KEY },
        update: { value: "true" },
        create: { key: TYPING_MIGRATED_KEY, value: "true" },
      });
    } catch (err) {
      console.error("Error migrating typing store:", err);
    } finally {
      migrationPromise = null;
    }
  })();
  return migrationPromise;
}

/**
 * Save a completed typing test attempt.
 */
export async function saveTypingAttemptAction(data: {
  language: TypingLanguage;
  mode: TypingMode;
  cpm: number;
  wpm: number;
  accuracy: number;
  errorsCount: number;
  totalChars: number;
  durationSeconds: number;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Не авторизован");
  }

  const duration = Number(data.durationSeconds);
  const totalChars = Number(data.totalChars);
  const cpm = Math.round(Number(data.cpm));
  const wpm = Math.round(Number(data.wpm));
  const accuracy = Number(data.accuracy);
  const errorsCount = Math.max(0, Math.round(Number(data.errorsCount) || 0));

  if (
    !Number.isFinite(duration) ||
    !Number.isFinite(totalChars) ||
    !Number.isFinite(cpm) ||
    !Number.isFinite(wpm) ||
    !Number.isFinite(accuracy) ||
    duration <= 0 ||
    totalChars <= 0 ||
    accuracy < 0 ||
    accuracy > 100
  ) {
    return { success: false, error: "Некорректные данные попытки" };
  }

  const minDurationByMode: Record<TypingMode, number> = {
    FREE: 10,
    TIME_15: 14,
    TIME_30: 29,
    TIME_60: 59,
    TIME_120: 119,
    WORDS_25: 8,
    WORDS_50: 16,
  };
  const minCharsByMode: Record<TypingMode, number> = {
    FREE: 50,
    TIME_15: 20,
    TIME_30: 20,
    TIME_60: 20,
    TIME_120: 20,
    WORDS_25: 80,
    WORDS_50: 160,
  };
  const minDuration = minDurationByMode[data.mode] ?? 10;
  const minChars = minCharsByMode[data.mode] ?? 20;

  if (duration < minDuration || totalChars < minChars || accuracy < 50) {
    return {
      success: false,
      error: "Попытка не соответствует минимальным требованиям и не засчитана",
    };
  }

  const safeErrors = Math.min(errorsCount, totalChars);
  const correctCharsApprox = Math.max(0, totalChars - safeErrors);
  const maxPossibleCpm = Math.round((correctCharsApprox / duration) * 60) + 10;
  if (cpm <= 0 || cpm > 850 || cpm > maxPossibleCpm) {
    return {
      success: false,
      error: "Некорректная скорость печати — результат не засчитан",
    };
  }

  await ensureTypingMigrated();

  const existingProfileRow = await prisma.typingProfile.findUnique({
    where: { studentId: session.user.id },
  });

  if (existingProfileRow?.lastAttemptAt) {
    const secondsSinceLast = (Date.now() - existingProfileRow.lastAttemptAt.getTime()) / 1000;
    if (Number.isFinite(secondsSinceLast) && secondsSinceLast < Math.min(duration, 8)) {
      return {
        success: false,
        error: "Слишком частая отправка результатов",
      };
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    include: {
      studentEnrollments: {
        include: { group: { select: { id: true, name: true } } },
      },
    },
  });

  if (!user) {
    throw new Error("Пользователь не найден");
  }

  const enrollment = user.studentEnrollments[0];
  const groupId = enrollment?.group?.id || null;
  const groupName = enrollment?.group?.name || "Лицей";
  const now = new Date();
  const safeWpm = Math.round(cpm / 5);
  const safeAccuracy = Number(accuracy.toFixed(1));
  const safeDuration = Math.round(duration);

  const createdAttempt = await prisma.typingAttempt.create({
    data: {
      studentId: user.id,
      groupId,
      groupName,
      language: data.language,
      mode: data.mode,
      cpm,
      wpm: safeWpm,
      accuracy: safeAccuracy,
      errorsCount: safeErrors,
      totalChars,
      durationSeconds: safeDuration,
      createdAt: now,
    },
  });

  const isBetterRu =
    data.language === "RU" && (!existingProfileRow?.bestRuCpm || cpm > existingProfileRow.bestRuCpm);
  const isBetterEn =
    data.language === "EN" && (!existingProfileRow?.bestEnCpm || cpm > existingProfileRow.bestEnCpm);
  const isBetterCode =
    data.language === "CODE" &&
    (!existingProfileRow?.bestCodeCpm || cpm > existingProfileRow.bestCodeCpm);

  const upsertedProfile = await prisma.typingProfile.upsert({
    where: { studentId: user.id },
    update: {
      groupId,
      groupName,
      totalAttempts: { increment: 1 },
      lastAttemptAt: now,
      ...(isBetterRu
        ? { bestRuCpm: cpm, bestRuWpm: safeWpm, bestRuAccuracy: safeAccuracy, bestRuDate: now }
        : {}),
      ...(isBetterEn
        ? { bestEnCpm: cpm, bestEnWpm: safeWpm, bestEnAccuracy: safeAccuracy, bestEnDate: now }
        : {}),
      ...(isBetterCode
        ? { bestCodeCpm: cpm, bestCodeWpm: safeWpm, bestCodeAccuracy: safeAccuracy, bestCodeDate: now }
        : {}),
    },
    create: {
      studentId: user.id,
      groupId,
      groupName,
      totalAttempts: 1,
      lastAttemptAt: now,
      ...(data.language === "RU"
        ? { bestRuCpm: cpm, bestRuWpm: safeWpm, bestRuAccuracy: safeAccuracy, bestRuDate: now }
        : {}),
      ...(data.language === "EN"
        ? { bestEnCpm: cpm, bestEnWpm: safeWpm, bestEnAccuracy: safeAccuracy, bestEnDate: now }
        : {}),
      ...(data.language === "CODE"
        ? { bestCodeCpm: cpm, bestCodeWpm: safeWpm, bestCodeAccuracy: safeAccuracy, bestCodeDate: now }
        : {}),
    },
    include: {
      student: { select: { name: true, avatar: true, rollNumber: true } },
    },
  });

  const newAttempt: TypingAttemptItem = {
    id: createdAttempt.id,
    studentId: user.id,
    studentName: user.name || "Учащийся",
    studentAvatar: user.avatar,
    groupId: groupId || "general",
    groupName,
    language: data.language,
    mode: data.mode,
    cpm: createdAttempt.cpm,
    wpm: createdAttempt.wpm,
    accuracy: createdAttempt.accuracy,
    errorsCount: createdAttempt.errorsCount,
    totalChars: createdAttempt.totalChars,
    durationSeconds: createdAttempt.durationSeconds,
    createdAt: createdAttempt.createdAt.toISOString(),
  };

  const existingProfile = mapProfileToDTO(upsertedProfile);

  revalidatePath("/dashboard/lms/typing");
  revalidatePath(`/dashboard/students/${user.id}`);

  return {
    success: true,
    attempt: newAttempt,
    profile: existingProfile,
  };
}

/**
 * Get typing module initial data, leaderboard, and group results for teachers.
 */
export async function getTypingDataAction(selectedGroupId?: string) {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }

  const userId = session.user.id;
  const userRole = session.user.role || "STUDENT";
  const isTeacherOrAdmin = userRole === "ADMIN" || userRole === "TEACHER" || userRole === "ADMINISTRATION";

  // Fetch all groups for filter dropdown
  const [groups, currentUser] = await Promise.all([
    prisma.group.findMany({
      select: {
        id: true,
        name: true,
        course: true,
        students: {
          select: {
            student: {
              select: {
                id: true,
                name: true,
                avatar: true,
              },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      include: {
        studentEnrollments: {
          include: { group: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);

  await ensureTypingMigrated();

  const userGroupId = currentUser?.studentEnrollments[0]?.group?.id || groups[0]?.id;
  const activeGroupId = selectedGroupId || userGroupId;
  const targetGroup = groups.find((g) => g.id === activeGroupId) || groups[0];
  const groupStudentIds = targetGroup ? targetGroup.students.map((s) => s.student.id) : [];

  const profileInclude = {
    student: { select: { name: true, avatar: true, rollNumber: true } },
  };

  const [topRuRows, topEnRows, topCodeRows, myProfileRow, myAttemptRows, groupProfileRows] =
    await Promise.all([
      prisma.typingProfile.findMany({
        where: { bestRuCpm: { gt: 0 } },
        orderBy: { bestRuCpm: "desc" },
        take: 20,
        include: profileInclude,
      }),
      prisma.typingProfile.findMany({
        where: { bestEnCpm: { gt: 0 } },
        orderBy: { bestEnCpm: "desc" },
        take: 20,
        include: profileInclude,
      }),
      prisma.typingProfile.findMany({
        where: { bestCodeCpm: { gt: 0 } },
        orderBy: { bestCodeCpm: "desc" },
        take: 20,
        include: profileInclude,
      }),
      prisma.typingProfile.findUnique({
        where: { studentId: userId },
        include: profileInclude,
      }),
      prisma.typingAttempt.findMany({
        where: { studentId: userId },
        orderBy: { createdAt: "desc" },
        take: 15,
        include: {
          student: { select: { name: true, avatar: true } },
        },
      }),
      groupStudentIds.length > 0
        ? prisma.typingProfile.findMany({
            where: { studentId: { in: groupStudentIds } },
            include: profileInclude,
          })
        : Promise.resolve([]),
    ]);

  const topRU = topRuRows.map(mapProfileToDTO);
  const topEN = topEnRows.map(mapProfileToDTO);
  const topCODE = topCodeRows.map(mapProfileToDTO);
  const myProfile = myProfileRow ? mapProfileToDTO(myProfileRow) : null;

  const myRecentAttempts: TypingAttemptItem[] = myAttemptRows.map((a) => ({
    id: a.id,
    studentId: a.studentId,
    studentName: a.student?.name || "Учащийся",
    studentAvatar: a.student?.avatar || null,
    groupId: a.groupId || "general",
    groupName: a.groupName,
    language: a.language as TypingLanguage,
    mode: a.mode as TypingMode,
    cpm: a.cpm,
    wpm: a.wpm,
    accuracy: a.accuracy,
    errorsCount: a.errorsCount,
    totalChars: a.totalChars,
    durationSeconds: a.durationSeconds,
    createdAt: a.createdAt.toISOString(),
  }));

  // If teacher or admin, calculate group analytics
  let groupAnalytics = null;

  if (targetGroup) {
    const groupStudents = targetGroup.students.map((s) => s.student);
    const groupProfileMap = new Map(
      groupProfileRows.map((p) => [p.studentId, mapProfileToDTO(p)])
    );

    const studentRows = groupStudents.map((st) => {
      const prof = groupProfileMap.get(st.id);
      return {
        studentId: st.id,
        studentName: st.name,
        studentAvatar: st.avatar,
        bestRU: prof?.bestRU || null,
        bestEN: prof?.bestEN || null,
        bestCODE: prof?.bestCODE || null,
        totalAttempts: prof?.totalAttempts || 0,
        lastAttemptAt: prof?.lastAttemptAt || null,
      };
    });

    const activeCount = studentRows.filter((s) => s.totalAttempts > 0).length;

    // Calculate group average CPM (among active students)
    const ruAverages = studentRows
      .filter((s) => s.bestRU?.cpm)
      .map((s) => s.bestRU!.cpm);
    const groupAvgCpm =
      ruAverages.length > 0
        ? Math.round(ruAverages.reduce((a, b) => a + b, 0) / ruAverages.length)
        : 0;

    const groupTotalTests = studentRows.reduce((acc, s) => acc + s.totalAttempts, 0);

    // Find best student in group
    const topInGroup = [...studentRows]
      .filter((s) => s.bestRU?.cpm)
      .sort((a, b) => (b.bestRU?.cpm || 0) - (a.bestRU?.cpm || 0))[0] || null;

    groupAnalytics = {
      groupId: targetGroup.id,
      groupName: targetGroup.name,
      totalStudents: groupStudents.length,
      activeStudentsCount: activeCount,
      groupAvgCpm,
      groupTotalTests,
      topStudent: topInGroup
        ? {
            name: topInGroup.studentName,
            cpm: topInGroup.bestRU?.cpm || 0,
            accuracy: topInGroup.bestRU?.accuracy || 0,
          }
        : null,
      students: studentRows,
    };
  }

  return {
    currentUserId: userId,
    userRole,
    isTeacherOrAdmin,
    activeGroupId,
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      studentsCount: g.students.length,
    })),
    leaderboard: {
      topRU,
      topEN,
      topCODE,
    },
    myProfile,
    myRecentAttempts,
    groupAnalytics,
  };
}

/**
 * Reset all typing leaderboard records and attempt history (Admin / Administration only).
 */
export async function resetTypingLeaderboardAction() {
  const session = await auth();
  const role = session?.user?.role;
  if (!session?.user?.id || (role !== "ADMIN" && role !== "ADMINISTRATION")) {
    return {
      success: false,
      error: "Недостаточно прав для очистки рейтинга",
    };
  }

  try {
    await prisma.$transaction([
      prisma.typingAttempt.deleteMany({}),
      prisma.typingProfile.deleteMany({}),
      prisma.systemSetting.upsert({
        where: { key: TYPING_MIGRATED_KEY },
        update: { value: "true" },
        create: { key: TYPING_MIGRATED_KEY, value: "true" },
      }),
      prisma.systemSetting.upsert({
        where: { key: TYPING_RECORDS_SETTING_KEY },
        update: { value: JSON.stringify({ attempts: [], studentProfiles: {} }) },
        create: {
          key: TYPING_RECORDS_SETTING_KEY,
          value: JSON.stringify({ attempts: [], studentProfiles: {} }),
        },
      }),
    ]);
    revalidatePath("/dashboard/lms/typing");
    return { success: true };
  } catch (error) {
    console.error("resetTypingLeaderboardAction error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Не удалось очистить рейтинг",
    };
  }
}

