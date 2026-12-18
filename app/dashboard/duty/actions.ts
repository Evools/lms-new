"use server";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";

export interface DutyItemDTO {
  id: string;
  groupId: string;
  groupName: string;
  studentId: string;
  studentName: string;
  date: string;
  dayName: string;
  isLeader: boolean;
  isToday: boolean;
}

export interface DutyStudentDTO {
  id: string;
  name: string;
  isLeader: boolean;
  attendanceStatus?: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | null;
  attendanceComment?: string | null;
}

export interface DayDutyGroupDTO {
  dateStr: string;
  dayName: string;
  fullDate: string;
  isToday: boolean;
  isPast: boolean;
  isSunday: boolean;
  /** Leader (e.g. monitor / старший дежурный) */
  leaderStudent?: {
    id: string;
    name: string;
    attendanceStatus?: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | null;
    attendanceComment?: string | null;
  };
  /** 2–3 duty students for this day */
  dutyStudents: DutyStudentDTO[];
}

export interface GroupStudentWithDutyInfo {
  id: string;
  name: string;
  lastDutyDate?: string;
  lastDutyTimestamp?: number;
  totalDutiesCount: number;
  completedDutiesCount: number;
  isRecentDuty?: boolean;
  recentDutyNote?: string;
  isDutyExempt?: boolean;
  dutyExemptReason?: string | null;
  /** YYYY-MM-DD dates in the viewed week where this student has ABSENT/EXCUSED in Attendance */
  absentDates?: string[];
}

/** Format Date to YYYY-MM-DD in local time */
function formatLocalDateString(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Parse string (YYYY-MM-DD or ISO) or Date to UTC midnight Date */
function parseDateToUtc(dateInput: string | Date): Date {
  if (dateInput instanceof Date) {
    return new Date(Date.UTC(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate(), 0, 0, 0, 0));
  }
  const str = String(dateInput).split("T")[0];
  const parts = str.split("-").map(Number);
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0));
  }
  const d = new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

/** Get Monday of target week (offset in weeks from current week) as local date */
function getMondayOfCurrentWeek(weekOffset: number = 0): Date {
  const now = new Date();
  const day = now.getDay();
  const distance = day === 0 ? -6 : 1 - day;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + distance + weekOffset * 7, 0, 0, 0, 0);
}

/** Check if current user is authorized to edit/manage duty schedule for given groupId */
export async function checkDutyPermission(groupId: string): Promise<boolean> {
  const session = await auth();
  if (!session?.user) return false;
  if (session.user.role === "ADMIN" || session.user.role === "TEACHER") return true;

  if (!groupId) return false;
  const group = await prisma.group.findUnique({
    where: { id: groupId },
    select: { monitorId: true, deputyMonitorId: true },
  });
  if (!group) return false;

  return group.monitorId === session.user.id || group.deputyMonitorId === session.user.id;
}

export async function getDutyScheduleAction(
  selectedGroupId?: string,
  weekOffset: number = 0
): Promise<{
  groups: { id: string; name: string; isDutyEnabled: boolean }[];
  weeklyDays: DayDutyGroupDTO[];
  allSchedules: DutyItemDTO[];
  groupStudents: GroupStudentWithDutyInfo[];
  groupDutyStats: StudentDutyStatDTO[];
  selectedGroupId: string;
  isDutyEnabled?: boolean;
  canManageDuty?: boolean;
  groupDutySettings?: DutySettingsOptions;
}> {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    let groupWhere: Record<string, unknown> | undefined = undefined;

    if (role === "STUDENT" && userId) {
      groupWhere = {
        OR: [
          { students: { some: { studentId: userId } } },
          { monitorId: userId },
          { deputyMonitorId: userId },
        ],
      };
    } else if (role === "TEACHER" && userId) {
      groupWhere = {
        OR: [
          { curatorId: userId },
          { classTeacherId: userId },
          { additionalTeachers: { some: { teacherId: userId } } },
          { groupSubjects: { some: { teacherId: userId } } },
        ],
      };
    }

    const groups = await prisma.group.findMany({
      where: groupWhere,
      select: { id: true, name: true, isDutyEnabled: true },
      orderBy: { name: "asc" },
    });

    const allowedGroupIds = groups.map((g) => g.id);
    let targetGroupId = selectedGroupId || "";

    if (role === "STUDENT" && userId) {
      if (!targetGroupId || !allowedGroupIds.includes(targetGroupId)) {
        targetGroupId = allowedGroupIds[0] || "";
      }
    } else {
      if (!targetGroupId) {
        targetGroupId = allowedGroupIds[0] || groups[0]?.id || "";
      }
    }

    if (!targetGroupId) {
      return {
        groups,
        weeklyDays: [],
        allSchedules: [],
        groupStudents: [],
        groupDutyStats: [],
        selectedGroupId: "",
        isDutyEnabled: true,
        canManageDuty: false,
      };
    }

    const now = new Date();
    const monday = getMondayOfCurrentWeek(weekOffset);
    const dayNames = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];

    const startDate = parseDateToUtc(monday);
    const endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000);
    const todayUtc = parseDateToUtc(now);
    const yesterdayUtc = new Date(todayUtc.getTime() - 24 * 60 * 60 * 1000);
    const todayEndUtc = new Date(todayUtc.getTime() + 24 * 60 * 60 * 1000);

    // Run independent group queries concurrently in parallel via Promise.all
    const [groupData, groupDutySettings, initialWeekSchedules, initialHistoricalDuties, weekAttendances] = await Promise.all([
      prisma.group.findUnique({
        where: { id: targetGroupId },
        include: {
          monitor: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } },
          deputyMonitor: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } },
          students: {
            include: { student: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } } },
            orderBy: { student: { name: "asc" } },
          },
        },
      }),
      getGroupDutySettings(targetGroupId),
      prisma.dutySchedule.findMany({
        where: {
          groupId: targetGroupId,
          date: { gte: startDate, lt: endDate },
        },
        include: {
          student: { select: { id: true, name: true } },
          group: { select: { id: true, name: true } },
        },
        orderBy: { date: "asc" },
      }),
      prisma.dutySchedule.findMany({
        where: { groupId: targetGroupId },
        select: { studentId: true, date: true, isLeader: true },
        orderBy: { date: "desc" },
      }),
      prisma.attendance.findMany({
        where: {
          groupSubject: { groupId: targetGroupId },
          date: { gte: startDate, lt: endDate },
        },
        select: {
          studentId: true,
          date: true,
          status: true,
          comment: true,
        },
      }),
    ]);

    const targetGroupIsDutyEnabled = groupData ? groupData.isDutyEnabled : true;
    const isMonitor = Boolean(userId && groupData?.monitor?.id === userId);
    const isDeputyMonitor = Boolean(userId && groupData?.deputyMonitor?.id === userId);
    const canManageDuty = role === "ADMIN" || role === "TEACHER" || isMonitor || isDeputyMonitor;

    let dbSchedules = initialWeekSchedules;
    let allHistoricalDuties = initialHistoricalDuties;

    // AUTO-ROTATION ON VIEW: Only auto-generate for current week (weekOffset === 0)
    // if duty is enabled for this group and no schedule exists yet.
    if (weekOffset === 0 && targetGroupIsDutyEnabled && dbSchedules.length === 0) {
      try {
        await internalGenerateWeeklyDuty(targetGroupId, groupDutySettings);
        // Re-fetch week schedules & historical duties after generating
        const [refreshedWeek, refreshedHistorical] = await Promise.all([
          prisma.dutySchedule.findMany({
            where: {
              groupId: targetGroupId,
              date: { gte: startDate, lt: endDate },
            },
            include: {
              student: { select: { id: true, name: true } },
              group: { select: { id: true, name: true } },
            },
            orderBy: { date: "asc" },
          }),
          prisma.dutySchedule.findMany({
            where: { groupId: targetGroupId },
            select: { studentId: true, date: true, isLeader: true },
            orderBy: { date: "desc" },
          }),
        ]);
        dbSchedules = refreshedWeek;
        allHistoricalDuties = refreshedHistorical;
      } catch (autoGenErr) {
        console.error("Auto-rotation on view error:", autoGenErr);
      }
    }

    // Build groupStudents list
    let groupStudents: GroupStudentWithDutyInfo[] = [];
    if (groupData) {
      groupStudents = groupData.students.map((gs) => ({
        id: gs.student.id,
        name: gs.student.name,
        isDutyExempt: gs.student.isDutyExempt,
        dutyExemptReason: gs.student.dutyExemptReason,
        totalDutiesCount: 0,
        completedDutiesCount: 0,
        lastDutyTimestamp: 0,
      }));

      // Ensure monitor and deputyMonitor are present in groupStudents list
      if (groupData.monitor && !groupStudents.some((s) => s.id === groupData.monitor!.id)) {
        groupStudents.push({
          id: groupData.monitor.id,
          name: groupData.monitor.name,
          isDutyExempt: groupData.monitor.isDutyExempt,
          dutyExemptReason: groupData.monitor.dutyExemptReason,
          totalDutiesCount: 0,
          completedDutiesCount: 0,
          lastDutyTimestamp: 0,
        });
      }
      if (groupData.deputyMonitor && !groupStudents.some((s) => s.id === groupData.deputyMonitor!.id)) {
        groupStudents.push({
          id: groupData.deputyMonitor.id,
          name: groupData.deputyMonitor.name,
          isDutyExempt: groupData.deputyMonitor.isDutyExempt,
          dutyExemptReason: groupData.deputyMonitor.dutyExemptReason,
          totalDutiesCount: 0,
          completedDutiesCount: 0,
          lastDutyTimestamp: 0,
        });
      }
    }

    // Calculate historical statistics and last duty info
    const totalDutyCount: Record<string, number> = {};
    const completedDutyCount: Record<string, number> = {};
    const scheduledDutyCount: Record<string, number> = {};
    const lastDutyTimestampMap: Record<string, number> = {};
    const lastDutyFormattedMap: Record<string, string> = {};

    groupStudents.forEach((s) => {
      totalDutyCount[s.id] = 0;
      completedDutyCount[s.id] = 0;
      scheduledDutyCount[s.id] = 0;
      lastDutyTimestampMap[s.id] = 0;
    });

    allHistoricalDuties.forEach((d) => {
      const sDate = new Date(d.date);
      const sUtc = parseDateToUtc(sDate);
      const sTime = sUtc.getTime();
      const isCompleted = sTime < todayEndUtc.getTime();

      if (totalDutyCount[d.studentId] !== undefined) {
        totalDutyCount[d.studentId]++;
        if (isCompleted) {
          completedDutyCount[d.studentId]++;
        } else {
          scheduledDutyCount[d.studentId]++;
        }
      }

      if (!lastDutyTimestampMap[d.studentId] || sTime > lastDutyTimestampMap[d.studentId]) {
        lastDutyTimestampMap[d.studentId] = sTime;
        const dFormatted = sDate.toLocaleDateString("ru-RU", { day: "numeric", month: "numeric" });
        if (sTime === yesterdayUtc.getTime()) {
          lastDutyFormattedMap[d.studentId] = `Вчера (${dFormatted})`;
        } else if (sTime === todayUtc.getTime()) {
          lastDutyFormattedMap[d.studentId] = `Сегодня (${dFormatted})`;
        } else if (sTime > todayUtc.getTime()) {
          lastDutyFormattedMap[d.studentId] = `В плане на ${dFormatted}`;
        } else {
          lastDutyFormattedMap[d.studentId] = dFormatted;
        }
      }
    });

    // Populate groupStudents with accurate historical duty info
    groupStudents = groupStudents.map((s) => {
      const total = totalDutyCount[s.id] || 0;
      const completed = completedDutyCount[s.id] || 0;
      const lastTs = lastDutyTimestampMap[s.id] || 0;
      const lastFormatted = lastDutyFormattedMap[s.id];

      let note = "";
      if (total === 0) {
        note = "Еще не дежурил(а)";
      } else if (lastFormatted?.startsWith("Сегодня")) {
        note = "Дежурит сегодня";
      } else if (lastFormatted?.startsWith("Вчера")) {
        note = `Отдежурил(а) вчера (всего: ${total})`;
      } else if (lastFormatted?.startsWith("В плане")) {
        note = `${lastFormatted} (всего: ${total})`;
      } else {
        note = `Отдежурил(а) ${lastFormatted} (всего: ${total})`;
      }

      return {
        ...s,
        totalDutiesCount: total,
        completedDutiesCount: completed,
        lastDutyTimestamp: lastTs,
        lastDutyDate: lastFormatted || "Еще не дежурил(а)",
        isRecentDuty: total > 0,
        recentDutyNote: note,
      };
    });

    // Calculate groupDutyStats for the "Аудит и рейтинг" tab (zero extra DB queries!)
    const groupDutyStats: StudentDutyStatDTO[] = groupStudents.map((s) => ({
      studentId: s.id,
      studentName: s.name,
      completedDutiesCount: completedDutyCount[s.id] || 0,
      scheduledDutiesCount: scheduledDutyCount[s.id] || 0,
      totalDutiesCount: totalDutyCount[s.id] || 0,
      lastDutyDate: lastDutyFormattedMap[s.id] || "Еще не дежурил(а)",
      isMonitor: Boolean(groupData?.monitor?.id === s.id),
      isDeputyMonitor: Boolean(groupData?.deputyMonitor?.id === s.id),
      isDutyExempt: s.isDutyExempt,
      dutyExemptReason: s.dutyExemptReason,
    }));

    // Helper map: key = `${studentId}_${dayDateStr}`
    const attendanceByStudentAndDay = new Map<
      string,
      { status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED"; comment: string | null }
    >();
    const absentDatesByStudent: Record<string, Set<string>> = {};
    weekAttendances.forEach((att) => {
      const attDateStr = formatLocalDateString(new Date(att.date));
      const key = `${att.studentId}_${attDateStr}`;
      const existing = attendanceByStudentAndDay.get(key);
      // Priority: ABSENT > EXCUSED > LATE > PRESENT
      if (
        !existing ||
        att.status === "ABSENT" ||
        (att.status === "EXCUSED" && existing.status !== "ABSENT") ||
        (att.status === "LATE" && existing.status === "PRESENT")
      ) {
        attendanceByStudentAndDay.set(key, {
          status: att.status as any,
          comment: att.comment,
        });
      }
      if (att.status === "ABSENT" || att.status === "EXCUSED") {
        if (!absentDatesByStudent[att.studentId]) {
          absentDatesByStudent[att.studentId] = new Set();
        }
        absentDatesByStudent[att.studentId].add(attDateStr);
      }
    });

    groupStudents = groupStudents.map((s) => ({
      ...s,
      absentDates: absentDatesByStudent[s.id] ? Array.from(absentDatesByStudent[s.id]) : [],
    }));

    const weeklyDays: DayDutyGroupDTO[] = [];

    for (let i = 0; i < 7; i++) {
      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const dStr = formatLocalDateString(d);
      const dayUtc = parseDateToUtc(d);
      const dayUtcNext = new Date(dayUtc.getTime() + 24 * 60 * 60 * 1000);

      const isToday =
        now.getFullYear() === d.getFullYear() &&
        now.getMonth() === d.getMonth() &&
        now.getDate() === d.getDate();
      const isSunday = i === 6;

      const dayScheds = dbSchedules.filter((s) => {
        const sDate = new Date(s.date);
        return sDate >= dayUtc && sDate < dayUtcNext;
      });

      const leaderSched = dayScheds.find((s) => s.isLeader);
      const dutyScheds = dayScheds.filter((s) => !s.isLeader);

      const rawLeaderObj = leaderSched
        ? { id: leaderSched.student.id, name: leaderSched.student.name }
        : undefined;

      const leaderAtt = rawLeaderObj
        ? attendanceByStudentAndDay.get(`${rawLeaderObj.id}_${dStr}`)
        : undefined;

      const leaderObj = rawLeaderObj
        ? {
          id: rawLeaderObj.id,
          name: rawLeaderObj.name,
          attendanceStatus: leaderAtt?.status || null,
          attendanceComment: leaderAtt?.comment || null,
        }
        : undefined;

      const dutyStudents: DutyStudentDTO[] = dutyScheds.map((s) => {
        const att = attendanceByStudentAndDay.get(`${s.student.id}_${dStr}`);
        return {
          id: s.student.id,
          name: s.student.name,
          isLeader: false,
          attendanceStatus: att?.status || null,
          attendanceComment: att?.comment || null,
        };
      });

      const isPast = dayUtc.getTime() < todayUtc.getTime() && !isToday;

      weeklyDays.push({
        dateStr: d.toLocaleDateString("ru-RU", { day: "numeric", month: "numeric" }),
        dayName: dayNames[i],
        fullDate: dStr,
        isToday,
        isPast,
        isSunday,
        leaderStudent: isSunday ? undefined : leaderObj,
        dutyStudents: isSunday ? [] : dutyStudents,
      });
    }

    const allSchedules: DutyItemDTO[] = dbSchedules.map((s) => ({
      id: s.id,
      groupId: s.groupId,
      groupName: s.group.name,
      studentId: s.studentId,
      studentName: s.student.name,
      date: new Date(s.date).toLocaleDateString("ru-RU"),
      dayName:
        dayNames[
        new Date(s.date).getDay() === 0 ? 6 : new Date(s.date).getDay() - 1
        ],
      isLeader: s.isLeader,
      isToday: new Date(s.date).toDateString() === now.toDateString(),
    }));

    return {
      groups,
      weeklyDays,
      allSchedules,
      groupStudents,
      groupDutyStats,
      selectedGroupId: targetGroupId,
      isDutyEnabled: targetGroupIsDutyEnabled,
      canManageDuty,
      groupDutySettings,
    };
  } catch (error) {
    console.error("Failed to fetch duty schedule:", error);
    return {
      groups: [],
      weeklyDays: [],
      allSchedules: [],
      groupStudents: [],
      groupDutyStats: [],
      selectedGroupId: "",
    };
  }
}

/** Manually add a student to a specific duty day */
export async function addDutyStudentAction(
  groupId: string,
  studentId: string,
  dateStr: string
) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для назначения дежурного" };
  }
  try {
    const targetDate = parseDateToUtc(dateStr);
    const dayStart = targetDate;
    const dayEnd = new Date(targetDate.getTime() + 24 * 60 * 60 * 1000);

    // Check if targetDate belongs to the current week; only auto-generate if current week is empty
    const currentWeekStart = parseDateToUtc(getMondayOfCurrentWeek(0));
    const currentWeekEnd = new Date(currentWeekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
    if (targetDate >= currentWeekStart && targetDate < currentWeekEnd) {
      const existingWeekRecords = await prisma.dutySchedule.count({
        where: {
          groupId,
          date: { gte: currentWeekStart, lt: currentWeekEnd },
        },
      });

      if (existingWeekRecords === 0) {
        // Auto-generate current week first with proper FAIR queue
        await generateWeeklyDutyAction(groupId);
      }
    }

    // Check not already assigned on this exact day as regular duty student
    const existing = await prisma.dutySchedule.findFirst({
      where: {
        groupId,
        studentId,
        date: { gte: dayStart, lt: dayEnd },
        isLeader: false,
      },
    });
    if (existing) return { success: false, error: "Студент уже назначен на этот день" };

    // Use upsert on composite unique key to avoid duplicate key violations
    await prisma.dutySchedule.upsert({
      where: {
        groupId_studentId_date: {
          groupId,
          studentId,
          date: targetDate,
        },
      },
      create: {
        groupId,
        studentId,
        date: targetDate,
        isLeader: false,
      },
      update: {
        isLeader: false,
      },
    });

    // Notify student about duty assignment
    try {
      const dateFormatted = targetDate.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
      });
      await prisma.notification.create({
        data: {
          userId: studentId,
          title: "Назначение на дежурство",
          message: `Вы назначены дежурным на ${dateFormatted}.`,
          type: "SYSTEM",
          link: "/dashboard/duty",
        },
      });
    } catch (notifErr) {
      console.error("Failed to notify student about duty:", notifErr);
    }

    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return { success: true };
  } catch (error) {
    console.error("Failed to add duty student:", error);
    return { success: false, error: error instanceof Error ? error.message : "Произошла ошибка при назначении дежурного" };
  }
}

/** Manually remove a student from a duty day */
export async function removeDutyStudentAction(
  groupId: string,
  studentId: string,
  dateStr: string
) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для удаления дежурного" };
  }
  try {
    const targetDate = parseDateToUtc(dateStr);
    const dayStart = targetDate;
    const dayEnd = new Date(targetDate.getTime() + 24 * 60 * 60 * 1000);

    // Check if targetDate belongs to the current week; only auto-generate if current week is empty
    const currentWeekStart = parseDateToUtc(getMondayOfCurrentWeek(0));
    const currentWeekEnd = new Date(currentWeekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
    if (targetDate >= currentWeekStart && targetDate < currentWeekEnd) {
      const existingWeekRecords = await prisma.dutySchedule.count({
        where: {
          groupId,
          date: { gte: currentWeekStart, lt: currentWeekEnd },
        },
      });

      if (existingWeekRecords === 0) {
        // Auto-generate current week first with proper FAIR queue
        await generateWeeklyDutyAction(groupId);
      }
    }

    await prisma.dutySchedule.deleteMany({
      where: {
        groupId,
        studentId,
        date: { gte: dayStart, lt: dayEnd },
        isLeader: false,
      },
    });

    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Произошла ошибка при удалении дежурного" };
  }
}

export interface AllGroupsTodayDutyDTO {
  groupId: string;
  groupName: string;
  leaderStudent?: { id: string; name: string };
  dutyStudents: { id: string; name: string }[];
}

export interface StudentDutyStatDTO {
  studentId: string;
  studentName: string;
  completedDutiesCount: number;
  scheduledDutiesCount: number;
  totalDutiesCount: number;
  lastDutyDate?: string;
  isMonitor: boolean;
  isDeputyMonitor?: boolean;
  isDutyExempt?: boolean;
  dutyExemptReason?: string | null;
  /** YYYY-MM-DD dates in the viewed week where this student has ABSENT/EXCUSED in Attendance */
  absentDates?: string[];
}

/** Fetch today's duty roster for ALL groups in the school */
export async function getAllGroupsTodayDutyAction(): Promise<AllGroupsTodayDutyDTO[]> {
  try {
    const now = new Date();
    const todayUtc = parseDateToUtc(now);
    const todayEndUtc = new Date(todayUtc.getTime() + 24 * 60 * 60 * 1000);

    const groups = await prisma.group.findMany({
      select: {
        id: true,
        name: true,
        monitor: { select: { id: true, name: true } },
        dutySchedules: {
          where: {
            date: { gte: todayUtc, lt: todayEndUtc },
          },
          include: {
            student: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { name: "asc" },
    });

    return groups.map((g) => {
      const leaderSched = g.dutySchedules.find((s) => s.isLeader);
      const dutyScheds = g.dutySchedules.filter((s) => !s.isLeader);

      return {
        groupId: g.id,
        groupName: g.name,
        leaderStudent: leaderSched
          ? { id: leaderSched.student.id, name: leaderSched.student.name }
          : g.monitor
            ? { id: g.monitor.id, name: g.monitor.name }
            : undefined,
        dutyStudents: dutyScheds.map((s) => ({
          id: s.student.id,
          name: s.student.name,
        })),
      };
    });
  } catch (error) {
    console.error("Error in getAllGroupsTodayDutyAction:", error);
    return [];
  }
}

/** Fetch duty statistics for all students in a specific group */
export async function getGroupDutyStatsAction(groupId: string): Promise<StudentDutyStatDTO[]> {
  try {
    const [group, allGroupSchedules] = await Promise.all([
      prisma.group.findUnique({
        where: { id: groupId },
        include: {
          monitor: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } },
          deputyMonitor: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } },
          students: {
            include: { student: { select: { id: true, name: true, isDutyExempt: true, dutyExemptReason: true } } },
            orderBy: { student: { name: "asc" } },
          },
        },
      }),
      prisma.dutySchedule.findMany({
        where: { groupId },
        select: { studentId: true, date: true, isLeader: true },
        orderBy: { date: "desc" },
      }),
    ]);

    if (!group) return [];

    const now = new Date();
    const todayUtc = parseDateToUtc(now);
    const yesterdayUtc = new Date(todayUtc.getTime() - 24 * 60 * 60 * 1000);
    const todayEndUtc = new Date(todayUtc.getTime() + 24 * 60 * 60 * 1000);

    const completedCounts: Record<string, number> = {};
    const scheduledCounts: Record<string, number> = {};
    const lastCompletedDates: Record<string, string> = {};

    allGroupSchedules.forEach((s) => {
      const sDate = new Date(s.date);
      const sUtc = parseDateToUtc(sDate);
      const isCompleted = sUtc.getTime() < todayEndUtc.getTime();

      if (isCompleted) {
        completedCounts[s.studentId] = (completedCounts[s.studentId] || 0) + 1;
        if (!lastCompletedDates[s.studentId]) {
          const dFormatted = sDate.toLocaleDateString("ru-RU", {
            day: "numeric",
            month: "numeric",
          });
          if (sUtc.getTime() === yesterdayUtc.getTime()) {
            lastCompletedDates[s.studentId] = `Вчера (${dFormatted})`;
          } else if (sUtc.getTime() === todayUtc.getTime()) {
            lastCompletedDates[s.studentId] = `Сегодня (${dFormatted})`;
          } else {
            lastCompletedDates[s.studentId] = dFormatted;
          }
        }
      } else {
        scheduledCounts[s.studentId] = (scheduledCounts[s.studentId] || 0) + 1;
      }
    });

    const resultStats: StudentDutyStatDTO[] = group.students.map((gs) => {
      const completed = completedCounts[gs.student.id] || 0;
      const scheduled = scheduledCounts[gs.student.id] || 0;
      return {
        studentId: gs.student.id,
        studentName: gs.student.name,
        completedDutiesCount: completed,
        scheduledDutiesCount: scheduled,
        totalDutiesCount: completed + scheduled,
        lastDutyDate: lastCompletedDates[gs.student.id] || "Еще не дежурил(а)",
        isMonitor: group.monitor?.id === gs.student.id,
        isDeputyMonitor: group.deputyMonitor?.id === gs.student.id,
        isDutyExempt: gs.student.isDutyExempt,
        dutyExemptReason: gs.student.dutyExemptReason,
      };
    });

    if (group.monitor && !resultStats.some((s) => s.studentId === group.monitor!.id)) {
      const mon = group.monitor;
      const completed = completedCounts[mon.id] || 0;
      const scheduled = scheduledCounts[mon.id] || 0;
      resultStats.push({
        studentId: mon.id,
        studentName: mon.name,
        completedDutiesCount: completed,
        scheduledDutiesCount: scheduled,
        totalDutiesCount: completed + scheduled,
        lastDutyDate: lastCompletedDates[mon.id] || "Еще не дежурил(а)",
        isMonitor: true,
        isDeputyMonitor: false,
        isDutyExempt: mon.isDutyExempt,
        dutyExemptReason: mon.dutyExemptReason,
      });
    }

    if (group.deputyMonitor && !resultStats.some((s) => s.studentId === group.deputyMonitor!.id)) {
      const dep = group.deputyMonitor;
      const completed = completedCounts[dep.id] || 0;
      const scheduled = scheduledCounts[dep.id] || 0;
      resultStats.push({
        studentId: dep.id,
        studentName: dep.name,
        completedDutiesCount: completed,
        scheduledDutiesCount: scheduled,
        totalDutiesCount: completed + scheduled,
        lastDutyDate: lastCompletedDates[dep.id] || "Еще не дежурил(а)",
        isMonitor: false,
        isDeputyMonitor: true,
        isDutyExempt: dep.isDutyExempt,
        dutyExemptReason: dep.dutyExemptReason,
      });
    }

    return resultStats;
  } catch (error) {
    console.error("Error in getGroupDutyStatsAction:", error);
    return [];
  }
}

/** Replace an absent student with another for a duty day */
export async function replaceDutyStudentAction(
  groupId: string,
  absentStudentId: string,
  replacementStudentId: string,
  dateStr: string
) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для замены дежурного" };
  }
  try {
    const targetDate = parseDateToUtc(dateStr);
    const dayStart = targetDate;
    const dayEnd = new Date(targetDate.getTime() + 24 * 60 * 60 * 1000);

    // Check if replacement student is exempt (ЛОВЗ)
    const repStudent = await prisma.user.findUnique({
      where: { id: replacementStudentId },
      select: { isDutyExempt: true, name: true },
    });
    if (repStudent?.isDutyExempt) {
      return { success: false, error: `Студент ${repStudent.name} освобожден(а) от дежурств (статус ЛОВЗ)` };
    }

    // Remove absent student
    await prisma.dutySchedule.deleteMany({
      where: { groupId, studentId: absentStudentId, date: { gte: dayStart, lt: dayEnd } },
    });

    // Add replacement safely with upsert
    await prisma.dutySchedule.upsert({
      where: {
        groupId_studentId_date: {
          groupId,
          studentId: replacementStudentId,
          date: targetDate,
        },
      },
      create: {
        groupId,
        studentId: replacementStudentId,
        date: targetDate,
        isLeader: false,
      },
      update: {
        isLeader: false,
      },
    });

    // Notify replacement student
    try {
      const dateFormatted = targetDate.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
      });
      await prisma.notification.create({
        data: {
          userId: replacementStudentId,
          title: "Назначение на дежурство (замена)",
          message: `Вы назначены дежурным на ${dateFormatted}.`,
          type: "SYSTEM",
          link: "/dashboard/duty",
        },
      });
    } catch (notifErr) {
      console.error("Failed to notify replacement student about duty:", notifErr);
    }

    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Произошла ошибка при замене дежурного" };
  }
}

export interface DutySettingsOptions {
  isDutyEnabled?: boolean;
  perDay?: number; // 1 | 2 | 3 | 4 | 5
  activeDays?: number[]; // 0 = Mon, 1 = Tue, 2 = Wed, 3 = Thu, 4 = Fri, 5 = Sat
  includeLeader?: boolean;
  responsibleMode?: "NONE" | "MONITOR" | "DEPUTY" | "CUSTOM";
  customResponsibleStudentId?: string;
  algorithm?: "FAIR" | "ALPHABETICAL" | "RANDOM";
  excludedStudentIds?: string[];
}

/** Fetch persistent duty settings for a group from DB (or fallback to group's actual class schedule) */
export async function getGroupDutySettings(groupId: string): Promise<DutySettingsOptions> {
  if (!groupId) {
    return {
      isDutyEnabled: true,
      perDay: 2,
      activeDays: [0, 1, 2, 3, 4],
      includeLeader: true,
      responsibleMode: "MONITOR",
      algorithm: "FAIR",
      excludedStudentIds: [],
    };
  }

  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: `duty_settings_${groupId}` },
    });
    if (setting?.value) {
      const parsed = JSON.parse(setting.value);
      if (parsed && typeof parsed === "object") {
        return {
          isDutyEnabled: parsed.isDutyEnabled ?? true,
          perDay: typeof parsed.perDay === "number" ? parsed.perDay : (typeof parsed.dutyPerDaySetting === "number" ? parsed.dutyPerDaySetting : 2),
          activeDays: Array.isArray(parsed.activeDays)
            ? parsed.activeDays
            : (Array.isArray(parsed.activeDutyDays) ? parsed.activeDutyDays : [0, 1, 2, 3, 4]),
          includeLeader: parsed.includeLeader ?? (parsed.responsibleMode !== "NONE"),
          responsibleMode: parsed.responsibleMode || "MONITOR",
          customResponsibleStudentId: parsed.customResponsibleStudentId || "",
          algorithm: parsed.algorithm || parsed.dutyAlgorithm || "FAIR",
          excludedStudentIds: Array.isArray(parsed.excludedStudentIds) ? parsed.excludedStudentIds : [],
        };
      }
    }
  } catch (err) {
    console.error("Failed to read group duty settings from DB:", err);
  }

  // If no saved settings exist in DB yet:
  // Check if group actually has any classes/attendances on Saturday (day 6 of week)
  let hasSaturday = false;
  try {
    const attendances = await prisma.attendance.findMany({
      where: { groupSubject: { groupId } },
      select: { date: true },
      take: 100,
    });
    hasSaturday = attendances.some((a) => new Date(a.date).getUTCDay() === 6);
  } catch {
    hasSaturday = false;
  }

  const defaultSettings: DutySettingsOptions = {
    isDutyEnabled: true,
    perDay: 2,
    activeDays: hasSaturday ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4], // Mon-Fri (5 days) by default if group has no Saturday classes!
    includeLeader: true,
    responsibleMode: "MONITOR",
    algorithm: "FAIR",
    excludedStudentIds: [],
  };

  // Cache default settings in systemSetting so future runs use the exact same configuration
  try {
    await prisma.systemSetting.upsert({
      where: { key: `duty_settings_${groupId}` },
      create: {
        key: `duty_settings_${groupId}`,
        value: JSON.stringify(defaultSettings),
      },
      update: {},
    });
  } catch {
    // ignore
  }

  return defaultSettings;
}

/** Save persistent group duty settings to DB and regenerate rotation using them */
export async function saveGroupDutySettingsAction(
  groupId: string,
  settings: DutySettingsOptions
): Promise<{ success: boolean; error?: string }> {
  try {
    const isAllowed = await checkDutyPermission(groupId);
    if (!isAllowed) {
      return { success: false, error: "Недостаточно прав для изменения настроек дежурств" };
    }

    const payload = {
      isDutyEnabled: settings.isDutyEnabled ?? true,
      perDay: settings.perDay ?? 2,
      activeDays: settings.activeDays ?? [0, 1, 2, 3, 4],
      includeLeader: settings.includeLeader ?? (settings.responsibleMode !== "NONE"),
      responsibleMode: settings.responsibleMode || "MONITOR",
      customResponsibleStudentId: settings.customResponsibleStudentId || "",
      algorithm: settings.algorithm || "FAIR",
      excludedStudentIds: settings.excludedStudentIds || [],
    };

    await prisma.systemSetting.upsert({
      where: { key: `duty_settings_${groupId}` },
      create: {
        key: `duty_settings_${groupId}`,
        value: JSON.stringify(payload),
      },
      update: {
        value: JSON.stringify(payload),
      },
    });

    if (settings.isDutyEnabled !== undefined) {
      await prisma.group.update({
        where: { id: groupId },
        data: { isDutyEnabled: settings.isDutyEnabled },
      });
    }

    // Immediately regenerate current week schedule using the newly saved settings
    const genRes = await internalGenerateWeeklyDuty(groupId, payload);
    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return genRes;
  } catch (error) {
    console.error("Failed to save group duty settings:", error);
    return { success: false, error: error instanceof Error ? error.message : "Ошибка при сохранении настроек" };
  }
}

export async function internalGenerateWeeklyDuty(
  groupId: string,
  options?: DutySettingsOptions,
  weekOffset: number = 0
): Promise<{ success: boolean; error?: string }> {
  try {
    // Merge with persisted group settings from DB
    const savedSettings = await getGroupDutySettings(groupId);
    const opts: DutySettingsOptions = {
      ...savedSettings,
      ...(options || {}),
    };

    const monday = getMondayOfCurrentWeek(weekOffset);
    const startDate = parseDateToUtc(monday);
    const endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000);

    if (opts.isDutyEnabled !== undefined) {
      await prisma.group.update({
        where: { id: groupId },
        data: { isDutyEnabled: opts.isDutyEnabled },
      });

      if (opts.isDutyEnabled === false) {
        await prisma.dutySchedule.deleteMany({
          where: { groupId, date: { gte: startDate, lt: endDate } },
        });
        return { success: true };
      }
    }
    const perDayOverride = opts.perDay;
    const activeDays = opts.activeDays || savedSettings.activeDays || [0, 1, 2, 3, 4];
    const includeLeader = opts.includeLeader ?? (opts.responsibleMode !== "NONE");
    const algorithm = opts.algorithm || "FAIR";
    const excludedIds = new Set(opts.excludedStudentIds || []);

    // Wipe current week's schedule before regenerating, so inactive days (like Saturday) or outdated assignments are cleanly removed
    await prisma.dutySchedule.deleteMany({
      where: {
        groupId,
        date: { gte: startDate, lt: endDate },
      },
    });

    const group = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        monitor: { select: { id: true, isDutyExempt: true } },
        deputyMonitor: { select: { id: true, isDutyExempt: true } },
        students: {
          include: { student: { select: { id: true, name: true, isDutyExempt: true } } },
          orderBy: { student: { name: "asc" } },
        },
      },
    });

    if (!group) {
      return { success: false, error: "Группа не найдена" };
    }

    // Collect all candidate student IDs (including enrolled students + monitor + deputyMonitor)
    const candidateMap = new Map<string, { id: string; isDutyExempt: boolean }>();
    group.students.forEach((gs) => {
      candidateMap.set(gs.student.id, {
        id: gs.student.id,
        isDutyExempt: Boolean(gs.student.isDutyExempt),
      });
    });
    if (group.monitor && !candidateMap.has(group.monitor.id)) {
      candidateMap.set(group.monitor.id, {
        id: group.monitor.id,
        isDutyExempt: Boolean(group.monitor.isDutyExempt),
      });
    }
    if (group.deputyMonitor && !candidateMap.has(group.deputyMonitor.id)) {
      candidateMap.set(group.deputyMonitor.id, {
        id: group.deputyMonitor.id,
        isDutyExempt: Boolean(group.deputyMonitor.isDutyExempt),
      });
    }

    // Eligible candidates (excluding ЛОВЗ / permanently exempt students and temporary exclusions)
    const candidateIds = Array.from(candidateMap.values())
      .filter((s) => !s.isDutyExempt && !excludedIds.has(s.id))
      .map((s) => s.id);

    if (candidateIds.length === 0) {
      return { success: false, error: "Все студенты группы исключены из дежурства" };
    }

    // Determine responsible / senior duty student ID
    let leaderIdToAssign: string | null = null;
    if (opts.responsibleMode === "NONE") {
      leaderIdToAssign = null;
    } else if (opts.responsibleMode === "DEPUTY") {
      leaderIdToAssign = group.deputyMonitor?.id || group.monitor?.id || null;
    } else if (opts.responsibleMode === "CUSTOM" && opts.customResponsibleStudentId) {
      leaderIdToAssign = opts.customResponsibleStudentId;
    } else if (opts.responsibleMode === "MONITOR" || includeLeader) {
      leaderIdToAssign = group.monitor?.id || null;
    }

    // Calculate perDay: perDayOverride if explicitly provided, otherwise auto (1 for <6, 2 for 6-35, 3 for >35)
    const perDay = perDayOverride && perDayOverride > 0
      ? perDayOverride
      : (candidateIds.length < 6 ? 1 : 2);

    // Fetch previous duty history strictly for this group before startDate
    const pastDuties = await prisma.dutySchedule.findMany({
      where: {
        groupId,
        studentId: { in: candidateIds },
        date: { lt: startDate },
        isLeader: false,
      },
      select: { studentId: true, date: true },
      orderBy: { date: "desc" },
    });

    const pastDutyCount: Record<string, number> = {};
    const lastDutyTime: Record<string, number> = {};
    candidateIds.forEach((id) => {
      pastDutyCount[id] = 0;
      lastDutyTime[id] = 0;
    });
    pastDuties.forEach((d) => {
      if (pastDutyCount[d.studentId] !== undefined) {
        pastDutyCount[d.studentId] = (pastDutyCount[d.studentId] || 0) + 1;
      }
      const t = new Date(d.date).getTime();
      if (!lastDutyTime[d.studentId] || t > lastDutyTime[d.studentId]) {
        lastDutyTime[d.studentId] = t;
      }
    });

    const currentWeekDutyCount: Record<string, number> = {};
    candidateIds.forEach((id) => { currentWeekDutyCount[id] = 0; });

    // Cleanly delete this week's schedules to regenerate a completely fresh, balanced week
    await prisma.dutySchedule.deleteMany({
      where: {
        groupId,
        date: { gte: startDate, lt: endDate },
      },
    });

    // Query group attendances for this week to skip students with НБ / ABSENT on specific days
    const weekAttendances = await prisma.attendance.findMany({
      where: {
        groupSubject: { groupId },
        date: { gte: startDate, lt: endDate },
      },
      select: {
        studentId: true,
        date: true,
        status: true,
      },
    });

    // Map of absent students per date string: key = `${studentId}_${YYYY-MM-DD}`
    const absentStudentsOnDate = new Set<string>();
    weekAttendances.forEach((att) => {
      if (att.status === "ABSENT" || att.status === "EXCUSED") {
        const dStr = formatLocalDateString(new Date(att.date));
        absentStudentsOnDate.add(`${att.studentId}_${dStr}`);
      }
    });

    const dutyEntriesToCreate: {
      groupId: string;
      studentId: string;
      date: Date;
      isLeader: boolean;
    }[] = [];

    for (let i = 0; i < 6; i++) {
      if (!activeDays.includes(i)) continue;

      const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const targetDate = parseDateToUtc(d);
      const targetTime = targetDate.getTime();
      const dStr = formatLocalDateString(d);

      // Determine leader for this day
      let effectiveLeaderId = leaderIdToAssign;
      if (effectiveLeaderId && absentStudentsOnDate.has(`${effectiveLeaderId}_${dStr}`)) {
        effectiveLeaderId = null;
      }

      // Filter out absent students and do not assign the leader as a regular duty student on the same day
      let dayCandidates = candidateIds.filter(
        (id) => !absentStudentsOnDate.has(`${id}_${dStr}`) && id !== effectiveLeaderId
      );

      // If all candidates are filtered out (extreme edge case), fallback to candidates other than leader
      if (dayCandidates.length === 0) {
        dayCandidates = candidateIds.filter((id) => id !== effectiveLeaderId);
        if (dayCandidates.length === 0) {
          dayCandidates = [...candidateIds];
        }
      }

      if (algorithm === "FAIR") {
        const COOLDOWN_MS = 2 * 24 * 60 * 60 * 1000; // Minimum 2-day rest between duties
        dayCandidates.sort((a, b) => {
          const weekA = currentWeekDutyCount[a] || 0;
          const weekB = currentWeekDutyCount[b] || 0;

          // 1. Strict anti-repeat in the same week: nobody serves twice until every candidate has served
          if (weekA !== weekB) return weekA - weekB;

          const timeA = lastDutyTime[a] || 0;
          const timeB = lastDutyTime[b] || 0;

          // 2. Cooldown guard: prevent back-to-back or every-other-day assignments
          const coolA = timeA > 0 && targetTime - timeA <= COOLDOWN_MS ? 1 : 0;
          const coolB = timeB > 0 && targetTime - timeB <= COOLDOWN_MS ? 1 : 0;
          if (coolA !== coolB) return coolA - coolB;

          // 3. Priority for students who have NEVER served duty (time === 0)
          const neverA = timeA === 0 ? 0 : 1;
          const neverB = timeB === 0 ? 0 : 1;
          if (neverA !== neverB) return neverA - neverB;

          // 4. Longest rest first: whoever served longest ago goes next
          if (timeA !== timeB) return timeA - timeB;

          // 5. Tie-breaker: fewer total duties all-time
          const totalA = (pastDutyCount[a] || 0) + weekA;
          const totalB = (pastDutyCount[b] || 0) + weekB;
          if (totalA !== totalB) return totalA - totalB;

          // 6. Stable tie-breaker by original alphabetical candidate index
          return candidateIds.indexOf(a) - candidateIds.indexOf(b);
        });
      } else if (algorithm === "RANDOM") {
        dayCandidates.sort((a, b) => {
          const weekDiff = (currentWeekDutyCount[a] || 0) - (currentWeekDutyCount[b] || 0);
          if (weekDiff !== 0) return weekDiff;
          return Math.random() - 0.5;
        });
      } else if (algorithm === "ALPHABETICAL") {
        // Walk through the alphabetical list without repeating the same students every day
        dayCandidates.sort((a, b) => {
          const weekDiff = (currentWeekDutyCount[a] || 0) - (currentWeekDutyCount[b] || 0);
          if (weekDiff !== 0) return weekDiff;
          const timeA = lastDutyTime[a] || 0;
          const timeB = lastDutyTime[b] || 0;
          if (timeA !== timeB) return timeA - timeB;
          return candidateIds.indexOf(a) - candidateIds.indexOf(b);
        });
      }

      const dayStudentIds: string[] = [];
      for (const id of dayCandidates) {
        if (dayStudentIds.length >= perDay) break;
        if (!dayStudentIds.includes(id)) {
          dayStudentIds.push(id);
        }
      }

      // Record duty counts & update lastDutyTime
      dayStudentIds.forEach((id) => {
        currentWeekDutyCount[id] = (currentWeekDutyCount[id] || 0) + 1;
        lastDutyTime[id] = targetTime;
      });

      // Collect duty entries for bulk creation
      for (const sid of dayStudentIds) {
        dutyEntriesToCreate.push({
          groupId,
          studentId: sid,
          date: targetDate,
          isLeader: false,
        });
      }

      // Collect leader/responsible entry if configured
      if (effectiveLeaderId && !dayStudentIds.includes(effectiveLeaderId)) {
        dutyEntriesToCreate.push({
          groupId,
          studentId: effectiveLeaderId,
          date: targetDate,
          isLeader: true,
        });
      }
    }

    if (dutyEntriesToCreate.length > 0) {
      await prisma.dutySchedule.createMany({
        data: dutyEntriesToCreate,
        skipDuplicates: true,
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to generate duty schedule:", error);
    return { success: false, error: error instanceof Error ? error.message : "Ошибка при генерации графика дежурств" };
  }
}

export async function generateWeeklyDutyAction(
  groupId: string,
  options?: number | DutySettingsOptions,
  weekOffset: number = 0
) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для генерации ротации" };
  }

  const opts: DutySettingsOptions = typeof options === "number" ? { perDay: options } : (options || {});
  const res = await internalGenerateWeeklyDuty(groupId, opts, weekOffset);
  if (res.success) {
    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
  }
  return res;
}

/** Mark a student as absent locally (no DB change — use replaceDutyStudentAction to swap in DB) */
export async function markDutyAbsentAction(
  _groupId: string,
  _studentId: string,
  _dateStr: string
) {
  return { success: true };
}

/** Clear duty schedule (for a specific group/week, or globally for ADMIN only) */
export async function clearDutyScheduleAction(groupId?: string, weekOffset?: number) {
  if (groupId) {
    const isAllowed = await checkDutyPermission(groupId);
    if (!isAllowed) return { success: false, error: "Недостаточно прав для очистки дежурств" };
  } else {
    const session = await auth();
    if (!session?.user || session.user.role !== "ADMIN") {
      return { success: false, error: "Только администратор может очистить график всех групп" };
    }
  }

  try {
    if (groupId && weekOffset !== undefined) {
      const monday = getMondayOfCurrentWeek(weekOffset);
      const startDate = parseDateToUtc(monday);
      const endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000);
      await prisma.dutySchedule.deleteMany({
        where: { groupId, date: { gte: startDate, lt: endDate } },
      });
    } else if (groupId) {
      await prisma.dutySchedule.deleteMany({
        where: { groupId },
      });
    } else {
      await prisma.dutySchedule.deleteMany({});
    }

    revalidatePath("/dashboard/duty");
    if (groupId) {
      revalidatePath(`/dashboard/groups/${groupId}`);
    }
    return { success: true };
  } catch (error) {
    console.error("clearDutyScheduleAction error:", error);
    return { success: false, error: "Ошибка при очистке дежурств" };
  }
}

/** Assign a student to duty as a disciplinary penalty */
export async function addDisciplinaryDutyAction(
  groupId: string,
  studentId: string,
  dateStr: string,
  _reason: string
) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для назначения дежурства" };
  }
  try {
    const targetDate = parseDateToUtc(dateStr);
    const dayStart = targetDate;
    const dayEnd = new Date(targetDate.getTime() + 24 * 60 * 60 * 1000);

    const existing = await prisma.dutySchedule.findFirst({
      where: {
        groupId,
        studentId,
        date: { gte: dayStart, lt: dayEnd },
        isLeader: false,
      },
    });
    if (existing) {
      return { success: false, error: "Студент уже назначен на дежурство в этот день" };
    }

    await prisma.dutySchedule.upsert({
      where: {
        groupId_studentId_date: {
          groupId,
          studentId,
          date: targetDate,
        },
      },
      create: { groupId, studentId, date: targetDate, isLeader: false },
      update: { isLeader: false },
    });

    // Notify student about disciplinary duty
    try {
      const dateFormatted = targetDate.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long",
      });
      const reasonText = _reason?.trim() ? ` Причина: ${_reason.trim()}` : "";
      await prisma.notification.create({
        data: {
          userId: studentId,
          title: "Внеочередное дежурство",
          message: `Вам назначено внеочередное дежурство на ${dateFormatted}.${reasonText}`,
          type: "SYSTEM",
          link: "/dashboard/duty",
        },
      });
    } catch (notifErr) {
      console.error("Failed to notify student about disciplinary duty:", notifErr);
    }

    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Произошла ошибка при добавлении дежурства" };
  }
}

export async function toggleGroupDutyAction(groupId: string, isDutyEnabled: boolean) {
  const isAllowed = await checkDutyPermission(groupId);
  if (!isAllowed) {
    return { success: false, error: "Недостаточно прав для настройки дежурств" };
  }
  try {
    await prisma.group.update({
      where: { id: groupId },
      data: { isDutyEnabled },
    });
    revalidatePath("/dashboard/duty");
    revalidatePath(`/dashboard/groups/${groupId}`);
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Ошибка изменения статуса дежурств" };
  }
}

/** Toggle student's permanent duty exemption (e.g. ЛОВЗ or medical exemption) */
export async function toggleStudentDutyExemptionAction(
  studentId: string,
  isDutyExempt: boolean,
  dutyExemptReason?: string | null,
  groupId?: string
) {
  if (groupId) {
    const isAllowed = await checkDutyPermission(groupId);
    if (!isAllowed) return { success: false, error: "Недостаточно прав" };
  } else {
    const session = await auth();
    if (
      !session?.user ||
      (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")
    ) {
      return { success: false, error: "Недостаточно прав" };
    }
  }

  try {
    await prisma.user.update({
      where: { id: studentId },
      data: {
        isDutyExempt,
        dutyExemptReason: isDutyExempt ? (dutyExemptReason || "ЛОВЗ") : null,
      },
    });

    // If student is now exempt, remove any upcoming scheduled duties
    if (isDutyExempt) {
      const now = new Date();
      const todayUtc = parseDateToUtc(now);
      await prisma.dutySchedule.deleteMany({
        where: {
          studentId,
          date: { gte: todayUtc },
          isLeader: false,
        },
      });
    }

    revalidatePath("/dashboard/duty");
    if (groupId) {
      revalidatePath(`/dashboard/groups/${groupId}`);
    }
    revalidatePath("/dashboard/groups");
    return { success: true };
  } catch (error) {
    console.error("Error toggling duty exemption:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Ошибка при сохранении статуса освобождения",
    };
  }
}

