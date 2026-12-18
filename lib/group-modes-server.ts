import { prisma } from "@/lib/prisma";
import type { GroupFormatMode } from "@/lib/group-modes";

export const COURSE_GROUPS_SETTING_KEY = "lms_course_group_ids_v1";

export async function getCourseGroupIds(): Promise<Set<string>> {
  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: COURSE_GROUPS_SETTING_KEY },
      select: { value: true },
    });
    if (!setting?.value) return new Set();
    const parsed = JSON.parse(setting.value);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

export async function setGroupFormatMode(
  groupId: string,
  mode: GroupFormatMode
): Promise<void> {
  const current = await getCourseGroupIds();
  if (mode === "COURSE") {
    current.add(groupId);
  } else {
    current.delete(groupId);
  }
  await prisma.systemSetting.upsert({
    where: { key: COURSE_GROUPS_SETTING_KEY },
    update: { value: JSON.stringify(Array.from(current)) },
    create: {
      key: COURSE_GROUPS_SETTING_KEY,
      value: JSON.stringify(Array.from(current)),
    },
  });
}

export async function isStudentCourseOnly(studentId: string): Promise<boolean> {
  const [enrollments, courseGroupIds] = await Promise.all([
    prisma.groupStudent.findMany({
      where: { studentId },
      select: { groupId: true },
    }),
    getCourseGroupIds(),
  ]);

  if (enrollments.length === 0 || courseGroupIds.size === 0) {
    return false;
  }

  return enrollments.every((e) => courseGroupIds.has(e.groupId));
}
