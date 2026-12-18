"use server";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { MaterialType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { awardXpOnce } from "@/lib/gamification-server";

export interface GroupItemDTO {
  id: string;
  name: string;
}

export interface GroupSubjectDTO {
  id: string;
  subjectId?: string;
  subjectName: string;
  teacherName: string;
  topicsCount?: number;
  materialsCount?: number;
  isLmsActive?: boolean;
}

export interface MaterialDTO {
  id: string;
  topicId: string;
  topicTitle: string;
  subjectName?: string;
  teacherName?: string;
  authorId: string;
  authorName: string;
  type: MaterialType;
  title: string;
  content?: string | null;
  fileUrl?: string | null;
  linkUrl?: string | null;
  isPublished: boolean;
  order?: number;
  createdAt: string;
}

export interface TopicDTO {
  id: string;
  groupSubjectId: string;
  subjectName: string;
  teacherName: string;
  title: string;
  description?: string | null;
  order: number;
  createdAt: string;
  materialsCount: number;
  assignmentsCount: number;
  testsCount: number;
  materials: MaterialDTO[];
}

export type QuestionTypeDTO =
  | "SINGLE"
  | "MULTIPLE"
  | "TEXT"
  | "TRUE_FALSE"
  | "ORDERING"
  | "BLANKS"
  | "CODE"
  | "MATCHING"
  | "NUMERICAL";

export type QuestionOptionItem = string | { left: string; right: string } | Record<string, unknown>;

export interface TestQuestionDTO {
  id: string;
  testId: string;
  type: QuestionTypeDTO;
  questionText: string;
  options: QuestionOptionItem[]; // parsed array or pair objects
  correctAnswer: string;
  points: number;
  order: number;
}

export interface TestSubmissionDTO {
  id: string;
  testId: string;
  studentId: string;
  studentName: string;
  score: number;
  maxScore: number;
  submittedAt: string;
}

export interface TestDTO {
  id: string;
  groupSubjectId: string;
  subjectName: string;
  customSubject?: string | null;
  topicId?: string | null;
  topicTitle?: string | null;
  teacherName: string;
  authorName: string;
  title: string;
  description?: string | null;
  timeLimit?: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  isPublished: boolean;
  createdAt: string;
  questionsCount: number;
  totalPoints: number;
  questions: TestQuestionDTO[];
  userSubmission?: TestSubmissionDTO | null;
  submissionsCount: number;
  submissions: TestSubmissionDTO[];
}

function parseTestDescription(rawDescription?: string | null): {
  description: string | null;
  customSubject: string | null;
} {
  if (!rawDescription) return { description: null, customSubject: null };
  const match = rawDescription.match(/^<!--custom_subject:(.*?)-->\n?/);
  if (match) {
    return {
      customSubject: match[1].trim(),
      description: rawDescription.replace(/^<!--custom_subject:.*?-->\n?/, "").trim() || null,
    };
  }
  return { description: rawDescription, customSubject: null };
}

function buildTestDescription(description?: string | null, customSubject?: string | null): string | null {
  const cleanDesc = description?.trim() || "";
  const cleanSubj = customSubject?.trim();
  if (!cleanSubj) return cleanDesc || null;
  return cleanDesc ? `<!--custom_subject:${cleanSubj}-->\n${cleanDesc}` : `<!--custom_subject:${cleanSubj}-->`;
}

/** Helper to retrieve accessible groups and groupSubjects based on user role */
async function getAccessibleLmsGroups(
  role: string,
  userId: string | undefined,
  groupId?: string
) {
  let groupWhere: Record<string, unknown> | undefined = undefined;

  if (role === "STUDENT" && userId) {
    const enrollments = await prisma.groupStudent.findMany({
      where: { studentId: userId },
      select: { groupId: true },
    });
    const studentGroupIds = enrollments.map((e) => e.groupId);
    groupWhere = { id: { in: studentGroupIds } };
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
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  const allowedGroupIds = groups.map((g) => g.id);
  let selectedGroupId = groupId || "";

  if (role === "STUDENT" || role === "TEACHER") {
    if (!selectedGroupId || !allowedGroupIds.includes(selectedGroupId)) {
      selectedGroupId = allowedGroupIds[0] || "";
    }
  } else {
    if (!selectedGroupId) {
      selectedGroupId = groups[0]?.id || "";
    }
  }

  let groupSubjectWhere: Record<string, unknown> = { groupId: selectedGroupId };

  if (role === "TEACHER" && userId && selectedGroupId) {
    const isLeader = await prisma.group.count({
      where: {
        id: selectedGroupId,
        OR: [
          { curatorId: userId },
          { classTeacherId: userId },
          { additionalTeachers: { some: { teacherId: userId } } },
        ],
      },
    });
    if (!isLeader) {
      groupSubjectWhere.teacherId = userId;
    }
  }

  return {
    groups,
    selectedGroupId,
    groupSubjectWhere,
  };
}

// -------------------------------------------------------------
// 1. LMS Overview Hub Data Action
// -------------------------------------------------------------
export async function getLmsOverviewDataAction(groupId?: string) {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    const { groups, selectedGroupId, groupSubjectWhere } =
      await getAccessibleLmsGroups(role, userId, groupId);

    if (!selectedGroupId) {
      return {
        groups: [],
        subjects: [],
        selectedGroupId: "",
        canCreate: role === "ADMIN" || role === "TEACHER",
        stats: { totalTopics: 0, totalMaterials: 0, totalTests: 0 },
        recentTopics: [],
        recentMaterials: [],
        recentTests: [],
      };
    }

    const groupSubjects = await prisma.groupSubject.findMany({
      where: groupSubjectWhere,
      include: {
        subject: { select: { name: true } },
        teacher: { select: { name: true } },
      },
    });

    const groupSubjectIds = groupSubjects.map((gs) => gs.id);

    const [totalTopics, totalMaterials, totalTests, dbTopics] =
      await Promise.all([
        prisma.topic.count({ where: { groupSubjectId: { in: groupSubjectIds } } }),
        prisma.material.count({
          where: { topic: { groupSubjectId: { in: groupSubjectIds } } },
        }),
        prisma.test.count({ where: { groupSubjectId: { in: groupSubjectIds } } }),
        prisma.topic.findMany({
          where: { groupSubjectId: { in: groupSubjectIds } },
          orderBy: { order: "asc" },
          include: {
            groupSubject: { include: { subject: true, teacher: true } },
            materials: { orderBy: { createdAt: "asc" } },
            tests: { include: { questions: true }, orderBy: { createdAt: "asc" } },
          },
        }),
      ]);

    const subjects: GroupSubjectDTO[] = groupSubjects.map((gs) => ({
      id: gs.id,
      subjectName: gs.subject.name,
      teacherName: gs.teacher.name,
    }));

    return {
      groups,
      subjects,
      selectedGroupId,
      canCreate: role === "ADMIN" || role === "TEACHER",
      stats: { totalTopics, totalMaterials, totalTests },
      topicsWithContent: dbTopics.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        order: t.order,
        subjectName: t.groupSubject.subject.name,
        teacherName: t.groupSubject.teacher.name,
        materials: t.materials.map((m) => ({
          id: m.id,
          type: m.type,
          title: m.title,
          content: m.content,
          fileUrl: m.fileUrl,
          linkUrl: m.linkUrl,
        })),
        tests: t.tests.map((test) => ({
          id: test.id,
          title: test.title,
          questionsCount: test.questions.length,
          timeLimit: test.timeLimit,
        })),
      })),
      recentTopics: dbTopics.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        subjectName: t.groupSubject.subject.name,
        teacherName: t.groupSubject.teacher.name,
        materialsCount: t.materials.length,
        createdAt: t.createdAt.toISOString(),
      })),
      recentMaterials: [],
      recentTests: [],
    };
  } catch (err) {
    console.error("getLmsOverviewDataAction error:", err);
    return {
      groups: [],
      subjects: [],
      selectedGroupId: "",
      canCreate: false,
      stats: { totalTopics: 0, totalMaterials: 0, totalTests: 0 },
      recentTopics: [],
      recentMaterials: [],
      recentTests: [],
    };
  }
}

// -------------------------------------------------------------
// 2. Topics Data & Actions
// -------------------------------------------------------------
export async function getTopicsDataAction(groupId?: string, groupSubjectId?: string) {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    const { groups, selectedGroupId, groupSubjectWhere } =
      await getAccessibleLmsGroups(role, userId, groupId);

    if (!selectedGroupId) {
      return {
        groups: [],
        subjects: [],
        topics: [],
        selectedGroupId: "",
        selectedGroupSubjectId: "",
        canCreate: role === "ADMIN" || role === "TEACHER",
      };
    }

    const groupSubjects = await prisma.groupSubject.findMany({
      where: groupSubjectWhere,
      include: {
        subject: { select: { name: true } },
        teacher: { select: { name: true } },
      },
    });

    const subjects: GroupSubjectDTO[] = groupSubjects.map((gs) => ({
      id: gs.id,
      subjectName: gs.subject.name,
      teacherName: gs.teacher.name,
    }));

    const selectedGroupSubjectId =
      groupSubjectId && groupSubjects.some((s) => s.id === groupSubjectId)
        ? groupSubjectId
        : "";

    const whereClause = selectedGroupSubjectId
      ? { groupSubjectId: selectedGroupSubjectId }
      : { groupSubjectId: { in: groupSubjects.map((gs) => gs.id) } };

    const dbTopics = await prisma.topic.findMany({
      where: whereClause,
      include: {
        groupSubject: {
          include: {
            subject: { select: { name: true } },
            teacher: { select: { name: true } },
          },
        },
        materials: {
          include: { author: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
        },
        assignments: { select: { id: true } },
        tests: { select: { id: true } },
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });

    const topics: TopicDTO[] = dbTopics.map((t) => ({
      id: t.id,
      groupSubjectId: t.groupSubjectId,
      subjectName: t.groupSubject.subject.name,
      teacherName: t.groupSubject.teacher.name,
      title: t.title,
      description: t.description,
      order: t.order,
      createdAt: t.createdAt.toISOString(),
      materialsCount: t.materials.length,
      assignmentsCount: t.assignments.length,
      testsCount: t.tests.length,
      materials: t.materials.map((m) => ({
        id: m.id,
        topicId: m.topicId,
        topicTitle: t.title,
        authorId: m.authorId,
        authorName: m.author.name,
        type: m.type,
        title: m.title,
        content: m.content,
        fileUrl: m.fileUrl,
        linkUrl: m.linkUrl,
        isPublished: m.isPublished,
        createdAt: m.createdAt.toISOString(),
      })),
    }));

    return {
      groups,
      subjects,
      topics,
      selectedGroupId,
      selectedGroupSubjectId,
      canCreate: role === "ADMIN" || role === "TEACHER",
    };
  } catch (err) {
    console.error("getTopicsDataAction error:", err);
    return {
      groups: [],
      subjects: [],
      topics: [],
      selectedGroupId: "",
      selectedGroupSubjectId: "",
      canCreate: false,
    };
  }
}

export async function createTopicAction(data: {
  groupSubjectId: string;
  title: string;
  description?: string;
  order?: number;
}) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для создания темы" };
    }

    if (!data.groupSubjectId || !data.title.trim()) {
      return { success: false, error: "Укажите дисциплину и название темы" };
    }

    await prisma.topic.create({
      data: {
        groupSubjectId: data.groupSubjectId,
        title: data.title.trim(),
        description: data.description?.trim() || null,
        order: data.order ?? 0,
      },
    });

    // Auto-activate subject in LMS when a topic is created
    try {
      const gs = await prisma.groupSubject.findUnique({
        where: { id: data.groupSubjectId },
        select: { subjectId: true },
      });
      if (gs?.subjectId) {
        const setting = await prisma.systemSetting.findUnique({
          where: { key: "lms_subjects_meta_v1" },
        });
        let metaMap: Record<string, any> = {};
        if (setting?.value) {
          try {
            metaMap = JSON.parse(setting.value);
          } catch {}
        }
        if (!metaMap[gs.subjectId]?.isLmsActive) {
          metaMap[gs.subjectId] = {
            ...(metaMap[gs.subjectId] || {}),
            isLmsActive: true,
          };
          await prisma.systemSetting.upsert({
            where: { key: "lms_subjects_meta_v1" },
            update: { value: JSON.stringify(metaMap) },
            create: {
              key: "lms_subjects_meta_v1",
              value: JSON.stringify(metaMap),
            },
          });
        }
      }
    } catch {}

    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms");
    revalidatePath("/dashboard/subjects");
    return { success: true };
  } catch (err) {
    console.error("createTopicAction error:", err);
    return { success: false, error: "Ошибка при создании темы" };
  }
}

export async function deleteTopicAction(topicId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав" };
    }

    await prisma.topic.delete({
      where: { id: topicId },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return { success: true };
  } catch (err) {
    console.error("deleteTopicAction error:", err);
    return { success: false, error: "Ошибка при удалении главы" };
  }
}

export async function updateTopicAction(topicId: string, data: { title: string; description?: string }) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для редактирования главы" };
    }

    if (!data.title.trim()) {
      return { success: false, error: "Укажите название главы" };
    }

    await prisma.topic.update({
      where: { id: topicId },
      data: {
        title: data.title.trim(),
        description: data.description?.trim() || null,
      },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return { success: true };
  } catch (err) {
    console.error("updateTopicAction error:", err);
    return { success: false, error: "Ошибка при обновлении главы" };
  }
}

// -------------------------------------------------------------
// 3. Materials Data & Actions
// -------------------------------------------------------------
export async function getMaterialsDataAction(groupId?: string, topicId?: string, type?: string) {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    const { groups, selectedGroupId, groupSubjectWhere } =
      await getAccessibleLmsGroups(role, userId, groupId);

    if (!selectedGroupId) {
      return {
        groups: [],
        subjects: [],
        topics: [],
        materials: [],
        selectedGroupId: "",
        canCreate: role === "ADMIN" || role === "TEACHER",
      };
    }

    const groupSubjects = await prisma.groupSubject.findMany({
      where: groupSubjectWhere,
      include: {
        subject: { select: { id: true, name: true } },
        teacher: { select: { name: true } },
        topics: {
          include: {
            materials: {
              where: role === "STUDENT" ? { isPublished: true } : undefined,
              select: { id: true },
            },
          },
        },
      },
    });

    // Read subjects extra metadata map (for manual LMS publishing status)
    const subjectsMetaSetting = await prisma.systemSetting.findUnique({
      where: { key: "lms_subjects_meta_v1" },
    });
    let subjectsMetaMap: Record<string, { isLmsActive?: boolean }> = {};
    if (subjectsMetaSetting?.value) {
      try {
        subjectsMetaMap = JSON.parse(subjectsMetaSetting.value);
      } catch {}
    }

    // Strict manual mode:
    // If isLmsActive is explicitly configured: obey it.
    // Otherwise (legacy): show if it has existing topics/materials.
    const activeGroupSubjects = groupSubjects.filter((gs) => {
      const meta = subjectsMetaMap[gs.subjectId];
      if (meta?.isLmsActive === true) return true;
      if (meta?.isLmsActive === false) return false;
      return gs.topics.length > 0;
    });

    const targetGroupSubjects =
      role === "STUDENT" ? activeGroupSubjects : groupSubjects;

    const subjects: GroupSubjectDTO[] = targetGroupSubjects.map((gs) => {
      const meta = subjectsMetaMap[gs.subjectId];
      const isLmsActive =
        meta?.isLmsActive !== undefined
          ? Boolean(meta.isLmsActive)
          : gs.topics.length > 0;

      return {
        id: gs.id,
        subjectId: gs.subjectId,
        subjectName: gs.subject.name,
        teacherName: gs.teacher.name,
        topicsCount: gs.topics.length,
        materialsCount: gs.topics.reduce((acc, t) => acc + t.materials.length, 0),
        isLmsActive,
      };
    });

    const dbTopics = await prisma.topic.findMany({
      where: {
        groupSubjectId: { in: targetGroupSubjects.map((gs) => gs.id) },
      },
      orderBy: { order: "asc" },
      include: {
        groupSubject: {
          include: {
            subject: { select: { name: true } },
            teacher: { select: { name: true } },
          },
        },
        materials: {
          where: role === "STUDENT" ? { isPublished: true } : undefined,
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
          include: {
            author: { select: { name: true } },
          },
        },
      },
    });

    const topicIds = dbTopics.map((t) => t.id);

    const whereClause: Record<string, unknown> = {
      topicId: topicId ? topicId : { in: topicIds },
    };

    if (role === "STUDENT") {
      whereClause.isPublished = true;
    }

    if (type && Object.values(MaterialType).includes(type as MaterialType)) {
      whereClause.type = type as MaterialType;
    }

    const dbMaterials = await prisma.material.findMany({
      where: whereClause,
      include: {
        topic: {
          include: {
            groupSubject: {
              include: {
                subject: { select: { name: true } },
                teacher: { select: { name: true } },
              },
            },
          },
        },
        author: { select: { name: true } },
      },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    });

    const materials: MaterialDTO[] = dbMaterials.map((m) => ({
      id: m.id,
      topicId: m.topicId,
      topicTitle: m.topic.title,
      subjectName: m.topic.groupSubject.subject.name,
      teacherName: m.topic.groupSubject.teacher.name,
      authorId: m.authorId,
      authorName: m.author.name,
      type: m.type,
      title: m.title,
      content: m.content,
      fileUrl: m.fileUrl,
      linkUrl: m.linkUrl,
      order: m.order,
      isPublished: m.isPublished,
      createdAt: m.createdAt.toISOString(),
    }));

    const topicsWithMaterials = dbTopics.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      order: t.order,
      subjectName: t.groupSubject.subject.name,
      teacherName: t.groupSubject.teacher.name,
      materials: t.materials.map((m) => ({
        id: m.id,
        topicId: m.topicId,
        topicTitle: t.title,
        subjectName: t.groupSubject.subject.name,
        teacherName: t.groupSubject.teacher.name,
        authorId: m.authorId,
        authorName: m.author.name,
        type: m.type,
        title: m.title,
        content: m.content,
        fileUrl: m.fileUrl,
        linkUrl: m.linkUrl,
        order: m.order,
        isPublished: m.isPublished,
        createdAt: m.createdAt.toISOString(),
      })),
    }));

    return {
      groups,
      subjects,
      topics: dbTopics.map((t) => ({
        id: t.id,
        title: t.title,
        groupSubjectId: t.groupSubjectId,
        subjectName: t.groupSubject.subject.name,
        teacherName: t.groupSubject.teacher.name,
      })),
      topicsWithMaterials,
      materials,
      selectedGroupId,
      canCreate: role === "ADMIN" || role === "TEACHER",
    };
  } catch (err) {
    console.error("getMaterialsDataAction error:", err);
    return {
      groups: [],
      subjects: [],
      topics: [],
      materials: [],
      selectedGroupId: "",
      canCreate: false,
    };
  }
}

export async function createMaterialAction(data: {
  groupId?: string;
  groupSubjectId?: string;
  topicId?: string;
  type: MaterialType;
  title: string;
  content?: string;
  fileUrl?: string;
  linkUrl?: string;
  isPublished?: boolean;
}) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для публикации материала" };
    }

    if (!data.title.trim() || !data.type) {
      return { success: false, error: "Укажите название и тип материала" };
    }

    let targetTopicId = data.topicId;

    // If no topic selected, auto-resolve or create "Общие материалы" topic for this group & subject
    if (!targetTopicId || targetTopicId === "none" || targetTopicId === "auto") {
      if (!data.groupId && !data.groupSubjectId) {
        return { success: false, error: "Укажите учебную группу или главу" };
      }

      // If specific discipline is targeted, use it directly
      let groupSubject = null;
      if (data.groupSubjectId) {
        groupSubject = await prisma.groupSubject.findUnique({
          where: { id: data.groupSubjectId },
        });
      }

      // Otherwise find first groupSubject for this group
      if (!groupSubject && data.groupId) {
        groupSubject = await prisma.groupSubject.findFirst({
          where: { groupId: data.groupId },
        });
      }

      // If no groupSubject exists yet, assign a default subject
      if (!groupSubject) {
        if (!data.groupId) {
          return { success: false, error: "Укажите учебную группу или главу" };
        }

        let defaultSubject = await prisma.subject.findFirst({
          where: { name: "Общие дисциплины" },
        });

        if (!defaultSubject) {
          defaultSubject = await prisma.subject.create({
            data: {
              name: "Общие дисциплины",
              code: "GEN-101",
              description: "Общие учебные материалы и дисциплины группы",
            },
          });
        }

        groupSubject = await prisma.groupSubject.create({
          data: {
            groupId: data.groupId,
            subjectId: defaultSubject.id,
            teacherId: session.user.id,
          },
        });
      }

      // Find or create default "Общие материалы" topic
      let defaultTopic = await prisma.topic.findFirst({
        where: {
          groupSubjectId: groupSubject.id,
          title: "Общие материалы",
        },
      });

      if (!defaultTopic) {
        defaultTopic = await prisma.topic.create({
          data: {
            groupSubjectId: groupSubject.id,
            title: "Общие материалы",
            description: "Раздел для общих учебных материалов и конспектов",
            order: 0,
          },
        });
      }

      targetTopicId = defaultTopic.id;
    }

    const existingCount = await prisma.material.count({
      where: { topicId: targetTopicId },
    });

    const createdMaterial = await prisma.material.create({
      data: {
        topicId: targetTopicId,
        authorId: session.user.id,
        type: data.type,
        title: data.title.trim(),
        content: data.content?.trim() || null,
        fileUrl: data.fileUrl?.trim() || null,
        linkUrl: data.linkUrl?.trim() || null,
        order: existingCount,
        isPublished: data.isPublished !== undefined ? data.isPublished : true,
      },
      include: {
        topic: {
          select: {
            id: true,
            groupSubjectId: true,
          },
        },
      },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return {
      success: true,
      materialId: createdMaterial.id,
      topicId: targetTopicId,
      subjectId: createdMaterial.topic?.groupSubjectId || undefined,
    };
  } catch (err) {
    console.error("createMaterialAction error:", err);
    return { success: false, error: "Ошибка при публикации материала" };
  }
}

export async function deleteMaterialAction(materialId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав" };
    }

    await prisma.material.delete({
      where: { id: materialId },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return { success: true };
  } catch (err) {
    console.error("deleteMaterialAction error:", err);
    return { success: false, error: "Ошибка при удалении материала" };
  }
}

export async function updateMaterialAction(
  materialId: string,
  data: {
    topicId?: string;
    type?: MaterialType;
    title?: string;
    content?: string;
    fileUrl?: string;
    linkUrl?: string;
    isPublished?: boolean;
  }
) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для редактирования материала" };
    }

    if (!data.title?.trim()) {
      return { success: false, error: "Укажите название материала" };
    }

    const updated = await prisma.material.update({
      where: { id: materialId },
      data: {
        topicId: data.topicId,
        type: data.type,
        title: data.title.trim(),
        content: data.content?.trim() || null,
        fileUrl: data.fileUrl?.trim() || null,
        linkUrl: data.linkUrl?.trim() || null,
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
      },
      include: {
        topic: {
          include: {
            groupSubject: true,
          },
        },
      },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return {
      success: true,
      materialId: updated.id,
      groupId: updated.topic.groupSubject.groupId,
      subjectId: updated.topic.groupSubject.id,
    };
  } catch (err) {
    console.error("updateMaterialAction error:", err);
    return { success: false, error: "Ошибка при обновлении материала" };
  }
}

export async function toggleMaterialPublishAction(materialId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для изменения статуса публикации" };
    }

    const material = await prisma.material.findUnique({
      where: { id: materialId },
      select: { id: true, isPublished: true },
    });

    if (!material) {
      return { success: false, error: "Материал не найден" };
    }

    const newStatus = !material.isPublished;

    const updated = await prisma.material.update({
      where: { id: materialId },
      data: { isPublished: newStatus },
      select: { id: true, isPublished: true },
    });

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");
    return { success: true, isPublished: updated.isPublished };
  } catch (err) {
    console.error("toggleMaterialPublishAction error:", err);
    return { success: false, error: "Ошибка при изменении статуса публикации" };
  }
}

export async function reorderMaterialsAction(topicId: string, orderedMaterialIds: string[]) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для сортировки материалов" };
    }

    if (!orderedMaterialIds || orderedMaterialIds.length === 0) {
      return { success: true };
    }

    await prisma.$transaction(
      orderedMaterialIds.map((id, index) =>
        prisma.material.update({
          where: { id },
          data: {
            order: index,
            ...(topicId ? { topicId } : {}),
          },
        })
      )
    );

    revalidatePath("/dashboard/lms/materials");
    return { success: true };
  } catch (err) {
    console.error("reorderMaterialsAction error:", err);
    return { success: false, error: "Ошибка при сохранении порядка материалов" };
  }
}

export async function reorderTopicsAction(orderedTopicIds: string[]) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для сортировки глав" };
    }

    if (!orderedTopicIds || orderedTopicIds.length === 0) {
      return { success: true };
    }

    await prisma.$transaction(
      orderedTopicIds.map((id, index) =>
        prisma.topic.update({
          where: { id },
          data: { order: index },
        })
      )
    );

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    return { success: true };
  } catch (err) {
    console.error("reorderTopicsAction error:", err);
    return { success: false, error: "Ошибка при сохранении порядка глав" };
  }
}

export async function getMaterialForEditAction(materialId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав" };
    }

    const material = await prisma.material.findUnique({
      where: { id: materialId },
      include: {
        topic: {
          include: {
            groupSubject: true,
          },
        },
      },
    });

    if (!material) {
      return { success: false, error: "Материал не найден" };
    }

    return {
      success: true,
      material: {
        id: material.id,
        topicId: material.topicId,
        groupId: material.topic.groupSubject.groupId,
        subjectId: material.topic.groupSubject.id,
        type: material.type,
        title: material.title,
        content: material.content || "",
        fileUrl: material.fileUrl || "",
        linkUrl: material.linkUrl || "",
        isPublished: material.isPublished,
      },
    };
  } catch (err) {
    console.error("getMaterialForEditAction error:", err);
    return { success: false, error: "Ошибка при получении данных материала" };
  }
}

// -------------------------------------------------------------
// 4. Tests Data & Actions
// -------------------------------------------------------------
export async function getTestsDataAction(groupId?: string, topicId?: string) {
  try {
    const session = await auth();
    const currentUserId = session?.user?.id;
    const role = session?.user?.role || "STUDENT";

    const { groups, selectedGroupId, groupSubjectWhere } =
      await getAccessibleLmsGroups(role, currentUserId, groupId);

    if (!selectedGroupId) {
      return {
        groups,
        subjects: [],
        topics: [],
        tests: [],
        selectedGroupId: "",
        canCreate: role === "ADMIN" || role === "TEACHER",
      };
    }

    const groupSubjects = await prisma.groupSubject.findMany({
      where: groupSubjectWhere,
      include: {
        subject: { select: { name: true } },
        teacher: { select: { name: true } },
      },
    });

    const subjects: GroupSubjectDTO[] = groupSubjects.map((gs) => ({
      id: gs.id,
      subjectName: gs.subject.name,
      teacherName: gs.teacher.name,
    }));

    const dbTopics = await prisma.topic.findMany({
      where: { groupSubjectId: { in: groupSubjects.map((gs) => gs.id) } },
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    });

    const whereClause: Record<string, unknown> = {
      groupSubjectId: { in: groupSubjects.map((gs) => gs.id) },
    };

    if (role === "STUDENT") {
      whereClause.isPublished = true;
    }

    if (topicId) {
      whereClause.topicId = topicId;
    }

    const dbTests = await prisma.test.findMany({
      where: whereClause,
      include: {
        groupSubject: { include: { subject: { select: { name: true } }, teacher: { select: { name: true } } } },
        topic: { select: { title: true } },
        author: { select: { name: true } },
        questions: { orderBy: { order: "asc" } },
        submissions: {
          include: { student: { select: { name: true } } },
          orderBy: { submittedAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const tests: TestDTO[] = dbTests.map((t) => {
      const userSub = currentUserId ? t.submissions.find((s) => s.studentId === currentUserId) : null;
      const totalPoints = t.questions.reduce((acc, q) => acc + (q.points || 1), 0);

      const parsedQuestions: TestQuestionDTO[] = t.questions.map((q) => {
        let parsedOptions: string[] = [];
        try {
          parsedOptions = JSON.parse(q.options);
        } catch {
          parsedOptions = [];
        }
        return {
          id: q.id,
          testId: q.testId,
          type: (q.type as "SINGLE" | "MULTIPLE" | "TEXT" | "TRUE_FALSE") || "SINGLE",
          questionText: q.questionText,
          options: parsedOptions,
          correctAnswer: q.correctAnswer,
          points: q.points,
          order: q.order,
        };
      });

      const parsedSubmissions: TestSubmissionDTO[] = t.submissions.map((s) => ({
        id: s.id,
        testId: s.testId,
        studentId: s.studentId,
        studentName: s.student.name,
        score: s.score,
        maxScore: s.maxScore,
        submittedAt: s.submittedAt.toISOString(),
      }));

      const { description: cleanDesc, customSubject } = parseTestDescription(t.description);

      return {
        id: t.id,
        groupSubjectId: t.groupSubjectId,
        subjectName: customSubject || t.groupSubject.subject.name,
        customSubject,
        topicId: t.topicId,
        topicTitle: t.topic?.title || null,
        teacherName: t.groupSubject.teacher.name,
        authorName: t.author.name,
        title: t.title,
        description: cleanDesc,
        timeLimit: t.timeLimit,
        shuffleQuestions: t.shuffleQuestions ?? false,
        shuffleOptions: t.shuffleOptions ?? false,
        isPublished: t.isPublished,
        createdAt: t.createdAt.toISOString(),
        questionsCount: t.questions.length,
        totalPoints,
        questions: parsedQuestions,
        userSubmission: userSub
          ? {
              id: userSub.id,
              testId: userSub.testId,
              studentId: userSub.studentId,
              studentName: userSub.student.name,
              score: userSub.score,
              maxScore: userSub.maxScore,
              submittedAt: userSub.submittedAt.toISOString(),
            }
          : null,
        submissionsCount: t.submissions.length,
        submissions: parsedSubmissions,
      };
    });

    return {
      groups,
      subjects,
      topics: dbTopics,
      tests,
      selectedGroupId,
      canCreate: role === "ADMIN" || role === "TEACHER",
    };
  } catch (err) {
    console.error("getTestsDataAction error:", err);
    return {
      groups: [],
      subjects: [],
      topics: [],
      tests: [],
      selectedGroupId: "",
      canCreate: false,
    };
  }
}

export async function createTestAction(data: {
  groupId?: string;
  groupSubjectId?: string;
  newSubjectName?: string;
  topicId?: string;
  title: string;
  description?: string;
  timeLimit?: number;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  isPublished?: boolean;
  questions: {
    type?: QuestionTypeDTO;
    questionText: string;
    options: QuestionOptionItem[];
    correctAnswer: string;
    points?: number;
  }[];
}) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для создания теста" };
    }

    let finalGroupSubjectId = data.groupSubjectId;

    // Custom subject name is isolated to the test itself (stored in description marker),
    // so we link to any existing GroupSubject of the group without adding a new Subject entity.
    if (!finalGroupSubjectId && data.groupId) {
      const existingGs = await prisma.groupSubject.findFirst({
        where: { groupId: data.groupId },
        select: { id: true },
      });
      if (existingGs) {
        finalGroupSubjectId = existingGs.id;
      }
    }

    if (!finalGroupSubjectId) {
      const anyGs = await prisma.groupSubject.findFirst({
        select: { id: true },
      });
      if (anyGs) finalGroupSubjectId = anyGs.id;
    }

    if (!finalGroupSubjectId || !data.title.trim() || !data.questions || data.questions.length === 0) {
      return { success: false, error: "Укажите дисциплину или название предмета, название теста и добавьте хотя бы 1 вопрос" };
    }

    let finalTopicId: string | null = null;
    if (data.topicId && data.topicId !== "none") {
      const topicExists = await prisma.topic.findUnique({
        where: { id: data.topicId },
        select: { id: true },
      });
      if (topicExists) {
        finalTopicId = topicExists.id;
      }
    }

    const isPublished = data.isPublished !== undefined ? data.isPublished : true;
    const finalDescription = buildTestDescription(data.description, data.newSubjectName);

    const test = await prisma.test.create({
      data: {
        // Create new test with shuffle options and multi-type questions
        groupSubjectId: finalGroupSubjectId,
        topicId: finalTopicId,
        authorId: session.user.id,
        title: data.title.trim(),
        description: finalDescription,
        timeLimit: data.timeLimit ? Number(data.timeLimit) : null,
        shuffleQuestions: !!data.shuffleQuestions,
        shuffleOptions: !!data.shuffleOptions,
        isPublished,
        questions: {
          create: data.questions.map((q, idx) => ({
            type: q.type || "SINGLE",
            questionText: q.questionText.trim(),
            options: JSON.stringify(
              q.options.filter((o) => (typeof o === "string" ? o.trim().length > 0 : !!o))
            ),
            correctAnswer: q.correctAnswer.trim(),
            points: q.points ? Number(q.points) : 1,
            order: idx,
          })),
        },
      },
    });

    // Notify students of the group if published
    if (isPublished) {
      try {
        const gs = await prisma.groupSubject.findUnique({
          where: { id: finalGroupSubjectId },
          include: {
            subject: { select: { name: true } },
            group: {
              include: {
                students: { select: { studentId: true } },
              },
            },
          },
        });

        const displaySubject = data.newSubjectName?.trim() || gs?.subject.name || "Предмет";

        if (gs && gs.group.students.length > 0) {
          await prisma.notification.createMany({
            data: gs.group.students.map((s) => ({
              userId: s.studentId,
              title: `Назначен тест: ${test.title}`,
              message: `Доступен тест по предмету "${displaySubject}".`,
              type: "TEST",
              link: "/dashboard/lms/tests",
            })),
          });
        }
      } catch (notifErr) {
        console.error("Failed to notify students about test:", notifErr);
      }
    }

    revalidatePath("/dashboard/lms/tests");
    revalidatePath("/dashboard/lms");
    return { success: true, testId: test.id };
  } catch (err) {
    console.error("createTestAction error:", err);
    return { success: false, error: "Ошибка при создании теста" };
  }
}

export async function toggleTestPublishAction(testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для изменения статуса публикации" };
    }

    const test = await prisma.test.findUnique({
      where: { id: testId },
      include: {
        groupSubject: {
          include: {
            subject: { select: { name: true } },
            group: {
              include: {
                students: { select: { studentId: true } },
              },
            },
          },
        },
      },
    });

    if (!test) {
      return { success: false, error: "Тест не найден" };
    }

    const newStatus = !test.isPublished;

    const updated = await prisma.test.update({
      where: { id: testId },
      data: { isPublished: newStatus },
      select: { id: true, isPublished: true },
    });

    // Notify students if newly published
    if (newStatus && test.groupSubject?.group?.students?.length) {
      try {
        const { customSubject } = parseTestDescription(test.description);
        const displaySubject = customSubject || test.groupSubject.subject.name;

        await prisma.notification.createMany({
          data: test.groupSubject.group.students.map((s) => ({
            userId: s.studentId,
            title: `Назначен тест: ${test.title}`,
            message: `Доступен тест по предмету "${displaySubject}".`,
            type: "TEST",
            link: "/dashboard/lms/tests",
          })),
        });
      } catch (notifErr) {
        console.error("Failed to notify students on test publish toggle:", notifErr);
      }
    }

    revalidatePath("/dashboard/lms/tests");
    revalidatePath("/dashboard/lms");
    return { success: true, isPublished: updated.isPublished };
  } catch (err) {
    console.error("toggleTestPublishAction error:", err);
    return { success: false, error: "Ошибка при изменении статуса публикации" };
  }
}

export async function getTestForEditAction(testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false, error: "Не авторизован" };
    }

    const test = await prisma.test.findUnique({
      where: { id: testId },
      include: {
        groupSubject: {
          include: {
            group: true,
            subject: true,
          },
        },
        questions: {
          orderBy: { order: "asc" },
        },
      },
    });

    if (!test) {
      return { success: false, error: "Тест не найден" };
    }

    const parsedQuestions = test.questions.map((q) => {
      let opts: string[] = [];
      try {
        opts = JSON.parse(q.options);
      } catch {
        opts = [];
      }
      return {
        id: q.id,
        type: (q.type as QuestionTypeDTO) || "SINGLE",
        questionText: q.questionText,
        options: opts,
        correctAnswer: q.correctAnswer,
        points: q.points,
      };
    });

    const { description: cleanDesc, customSubject } = parseTestDescription(test.description);

    return {
      success: true,
      test: {
        id: test.id,
        title: test.title,
        description: cleanDesc || "",
        customSubject: customSubject || null,
        timeLimit: test.timeLimit,
        shuffleQuestions: test.shuffleQuestions,
        shuffleOptions: test.shuffleOptions,
        isPublished: test.isPublished,
        groupId: test.groupSubject.groupId,
        groupSubjectId: test.groupSubjectId,
        topicId: test.topicId || "",
        questions: parsedQuestions,
      },
    };
  } catch (err) {
    console.error("getTestForEditAction error:", err);
    return { success: false, error: "Ошибка при получении теста" };
  }
}

export async function getTestForTakeAction(testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false, error: "Не авторизован" };
    }

    const test = await prisma.test.findUnique({
      where: { id: testId },
      include: {
        groupSubject: {
          include: {
            subject: { select: { name: true } },
            teacher: { select: { name: true } },
          },
        },
        questions: {
          orderBy: { order: "asc" },
        },
      },
    });

    if (!test) {
      return { success: false, error: "Тест не найден" };
    }

    const userRole = session.user.role || "STUDENT";
    const isTeacherOrAdmin = userRole === "ADMIN" || userRole === "TEACHER";

    if (!isTeacherOrAdmin && !test.isPublished) {
      return { success: false, error: "Этот тест находится в режиме черновика и временно недоступен" };
    }

    const existingSubmission = await prisma.testSubmission.findUnique({
      where: {
        testId_studentId: {
          testId,
          studentId: session.user.id,
        },
      },
    });

    let savedAnswers: Record<string, string> = {};
    if (existingSubmission?.answers) {
      try {
        const rawAnswers = JSON.parse(existingSubmission.answers);
        const nonMetaKeys = Object.keys(rawAnswers).filter((k) => !k.startsWith('_')).sort();
        test.questions.forEach((q, idx) => {
          if (rawAnswers[q.id] !== undefined) {
            savedAnswers[q.id] = rawAnswers[q.id];
          } else if (nonMetaKeys[idx] && rawAnswers[nonMetaKeys[idx]] !== undefined) {
            savedAnswers[q.id] = rawAnswers[nonMetaKeys[idx]];
          }
        });
        Object.assign(savedAnswers, rawAnswers);
      } catch {}
    }

    let questionsToUse = test.questions.map((q) => {
      let opts: string[] = [];
      try {
        opts = JSON.parse(q.options);
      } catch {
        opts = [];
      }
      return {
        id: q.id,
        type: (q.type as QuestionTypeDTO) || "SINGLE",
        questionText: q.questionText,
        options: test.shuffleOptions && !existingSubmission ? [...opts].sort(() => Math.random() - 0.5) : opts,
        points: q.points || 1,
        correctAnswer: isTeacherOrAdmin || existingSubmission ? q.correctAnswer : undefined,
      };
    });

    if (test.shuffleQuestions && !existingSubmission) {
      questionsToUse = questionsToUse.sort(() => Math.random() - 0.5);
    }

    const { description: cleanDesc, customSubject } = parseTestDescription(test.description);

    return {
      success: true,
      test: {
        id: test.id,
        title: test.title,
        description: cleanDesc || "",
        timeLimit: test.timeLimit,
        subjectName: customSubject || test.groupSubject.subject.name,
        teacherName: test.groupSubject.teacher.name,
        userRole,
        questions: questionsToUse,
        userSubmission: existingSubmission
          ? {
              id: existingSubmission.id,
              testId: existingSubmission.testId,
              studentId: existingSubmission.studentId,
              studentName: session.user.name || "",
              score: existingSubmission.score,
              maxScore: existingSubmission.maxScore,
              submittedAt: existingSubmission.submittedAt.toISOString(),
              answers: savedAnswers,
            }
          : null,
      },
    };
  } catch (err) {
    console.error("getTestForTakeAction error:", err);
    return { success: false, error: "Ошибка при загрузке теста" };
  }
}

export async function updateTestAction(
  testId: string,
  data: {
    groupId?: string;
    groupSubjectId?: string;
    newSubjectName?: string;
    topicId?: string;
    title: string;
    description?: string;
    timeLimit?: number;
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    isPublished?: boolean;
    questions: Array<{
      id?: string;
      type?: string;
      questionText: string;
      options: QuestionOptionItem[];
      correctAnswer: string;
      points?: number;
    }>;
  }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false, error: "Не авторизован" };
    }

    let finalGroupSubjectId = data.groupSubjectId;

    if (!finalGroupSubjectId && data.groupId) {
      const existingGs = await prisma.groupSubject.findFirst({
        where: { groupId: data.groupId },
        select: { id: true },
      });
      if (existingGs) finalGroupSubjectId = existingGs.id;
    }

    if (!finalGroupSubjectId) {
      const currentTest = await prisma.test.findUnique({
        where: { id: testId },
        select: { groupSubjectId: true },
      });
      if (currentTest) finalGroupSubjectId = currentTest.groupSubjectId;
    }

    if (!finalGroupSubjectId || !data.title.trim() || !data.questions || data.questions.length === 0) {
      return { success: false, error: "Укажите дисциплину или название предмета, название и добавьте хотя бы 1 вопрос" };
    }

    let finalTopicId: string | null = null;
    if (data.topicId && data.topicId !== "none") {
      const topicExists = await prisma.topic.findUnique({
        where: { id: data.topicId },
        select: { id: true },
      });
      if (topicExists) {
        finalTopicId = topicExists.id;
      }
    }

    const finalDescription = buildTestDescription(data.description, data.newSubjectName);

    await prisma.test.update({
      where: { id: testId },
      data: {
        groupSubjectId: finalGroupSubjectId,
        topicId: finalTopicId,
        title: data.title.trim(),
        description: finalDescription,
        timeLimit: data.timeLimit ? Number(data.timeLimit) : null,
        shuffleQuestions: !!data.shuffleQuestions,
        shuffleOptions: !!data.shuffleOptions,
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
      },
    });

    const existingQuestions = await prisma.testQuestion.findMany({
      where: { testId },
      orderBy: { order: "asc" },
    });
    const existingMap = new Map(existingQuestions.map((q) => [q.id, q]));
    const keptIds = new Set<string>();

    for (let idx = 0; idx < data.questions.length; idx++) {
      const q = data.questions[idx];
      const serializedOptions = JSON.stringify(
        q.options.filter((o) => (typeof o === "string" ? o.trim().length > 0 : !!o))
      );

      if (q.id && existingMap.has(q.id)) {
        keptIds.add(q.id);
        await prisma.testQuestion.update({
          where: { id: q.id },
          data: {
            type: q.type || "SINGLE",
            questionText: q.questionText.trim(),
            options: serializedOptions,
            correctAnswer: q.correctAnswer.trim(),
            points: q.points ? Number(q.points) : 1,
            order: idx,
          },
        });
      } else {
        const newQ = await prisma.testQuestion.create({
          data: {
            testId,
            type: q.type || "SINGLE",
            questionText: q.questionText.trim(),
            options: serializedOptions,
            correctAnswer: q.correctAnswer.trim(),
            points: q.points ? Number(q.points) : 1,
            order: idx,
          },
        });
        keptIds.add(newQ.id);
      }
    }

    const toDeleteIds = existingQuestions
      .filter((q) => !keptIds.has(q.id))
      .map((q) => q.id);

    if (toDeleteIds.length > 0) {
      await prisma.testQuestion.deleteMany({
        where: { id: { in: toDeleteIds } },
      });
    }

    revalidatePath("/dashboard/lms/tests");
    revalidatePath("/dashboard/lms");
    return { success: true };
  } catch (err) {
    console.error("updateTestAction error:", err);
    return { success: false, error: "Ошибка при обновлении теста" };
  }
}

export async function submitTestAnswersAction(data: {
  testId: string;
  answers: Record<string, string>; // questionId -> selectedOption/JSON
  tabSwitches?: number;
}) {
  try {
    const session = await auth();
    const studentId = session?.user?.id;

    if (!studentId) {
      return { success: false, error: "Вы должны быть авторизованы" };
    }

    const userRole = session?.user?.role || "STUDENT";
    if (userRole === "ADMIN" || userRole === "TEACHER") {
      return {
        success: false,
        error: "Администратор и Преподаватель не могут сдавать тест. Доступен только режим просмотра.",
      };
    }

    const test = await prisma.test.findUnique({
      where: { id: data.testId },
      include: { questions: true },
    });

    if (!test) {
      return { success: false, error: "Тест не найден" };
    }

    const existingSubmission = await prisma.testSubmission.findUnique({
      where: {
        testId_studentId: {
          testId: data.testId,
          studentId: studentId,
        },
      },
    });

    if (existingSubmission) {
      return {
        success: false,
        error: "Вы уже проходили этот тест. Повторное прохождение запрещено.",
      };
    }

    let userScore = 0;
    let maxScore = 0;

    test.questions.forEach((q) => {
      const qPoints = q.points || 1;
      maxScore += qPoints;
      const studentAnswer = data.answers[q.id];

      if (!studentAnswer || !String(studentAnswer).trim()) return;

      const qType = (q.type || "SINGLE").toUpperCase();

      if (qType === "MULTIPLE") {
        try {
          const correctArr: string[] = JSON.parse(q.correctAnswer).map((s: string) => s.trim().toLowerCase());
          const studentArr: string[] = JSON.parse(studentAnswer).map((s: string) => s.trim().toLowerCase());
          if (correctArr.length > 0 && Array.isArray(studentArr)) {
            let correctMatches = 0;
            let wrongSelections = 0;
            studentArr.forEach((opt) => {
              if (correctArr.includes(opt)) correctMatches++;
              else wrongSelections++;
            });
            // Partial credit: (correct matches - wrong choices) / total correct answers
            const ratio = Math.max(0, (correctMatches - wrongSelections) / correctArr.length);
            const earned = Math.round(ratio * qPoints * 100) / 100;
            userScore += earned;
          }
        } catch {
          if (studentAnswer.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()) {
            userScore += qPoints;
          }
        }
      } else if (qType === "MATCHING") {
        try {
          let correctPairs: Record<string, string> = {};
          try {
            correctPairs = JSON.parse(q.correctAnswer);
          } catch {
            correctPairs = {};
          }
          let studentPairs: Record<string, string> = {};
          try {
            studentPairs = JSON.parse(studentAnswer);
          } catch {
            studentPairs = {};
          }
          const keys = Object.keys(correctPairs);
          if (keys.length > 0) {
            let matched = 0;
            keys.forEach((k) => {
              if (studentPairs[k] && studentPairs[k].trim().toLowerCase() === correctPairs[k].trim().toLowerCase()) {
                matched++;
              }
            });
            const ratio = matched / keys.length;
            const earned = Math.round(ratio * qPoints * 100) / 100;
            userScore += earned;
          }
        } catch {}
      } else if (qType === "NUMERICAL") {
        try {
          let targetVal = 0;
          let tolerance = 0;
          try {
            const parsed = JSON.parse(q.correctAnswer);
            targetVal = Number(parsed.value ?? parsed.val ?? parsed);
            tolerance = Number(parsed.tolerance ?? 0);
          } catch {
            targetVal = Number(q.correctAnswer.replace(",", "."));
          }
          const studentVal = Number(String(studentAnswer).replace(",", "."));
          if (!isNaN(studentVal) && !isNaN(targetVal)) {
            if (Math.abs(studentVal - targetVal) <= (tolerance || 0.0001)) {
              userScore += qPoints;
            }
          }
        } catch {}
      } else if (qType === "ORDERING") {
        try {
          const correctArr: string[] = JSON.parse(q.correctAnswer).map((s: string) => s.trim());
          const studentArr: string[] = JSON.parse(studentAnswer).map((s: string) => s.trim());
          if (
            correctArr.length === studentArr.length &&
            correctArr.every((val, index) => val === studentArr[index])
          ) {
            userScore += qPoints;
          }
        } catch {
          if (studentAnswer.trim() === q.correctAnswer.trim()) {
            userScore += qPoints;
          }
        }
      } else if (qType === "BLANKS") {
        try {
          const correctArr: string[] = JSON.parse(q.correctAnswer).map((s: string) => s.trim().toLowerCase());
          const studentArr: string[] = JSON.parse(studentAnswer).map((s: string) => s.trim().toLowerCase());
          if (correctArr.length > 0 && Array.isArray(studentArr)) {
            let matches = 0;
            correctArr.forEach((c, idx) => {
              if (studentArr[idx] && studentArr[idx] === c) {
                matches++;
              }
            });
            const ratio = matches / correctArr.length;
            userScore += Math.round(ratio * qPoints * 100) / 100;
          }
        } catch {
          if (studentAnswer.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()) {
            userScore += qPoints;
          }
        }
      } else if (qType === "TEXT") {
        if (studentAnswer.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()) {
          userScore += qPoints;
        }
      } else {
        // SINGLE, TRUE_FALSE, CODE
        if (studentAnswer.trim() === q.correctAnswer.trim()) {
          userScore += qPoints;
        }
      }
    });

    userScore = Math.round(userScore * 100) / 100;

    const createdTestSub = await prisma.testSubmission.create({
      data: {
        testId: data.testId,
        studentId: studentId,
        score: userScore,
        maxScore,
        answers: JSON.stringify({
          ...data.answers,
          ...(data.tabSwitches ? { _tabSwitches: data.tabSwitches } : {}),
        }),
      },
    });

    if (maxScore > 0) {
      const pct = Math.round((userScore / maxScore) * 100);
      if (pct >= 60) {
        const xpAmount = pct >= 90 ? 100 : pct >= 75 ? 70 : 40;
        await awardXpOnce({
          userId: studentId,
          amount: xpAmount,
          reason: `Тест пройден (${pct}%)`,
          sourceKey: `test:${createdTestSub.id}`,
        });
      }
    }

    revalidatePath("/dashboard/lms/tests");
    revalidatePath(`/dashboard/lms/tests/${data.testId}/results`);
    return { success: true, score: userScore, maxScore };
  } catch (err) {
    console.error("submitTestAnswersAction error:", err);
    return { success: false, error: "Ошибка при отправке ответов" };
  }
}

export async function deleteTestAction(testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав" };
    }

    await prisma.test.delete({
      where: { id: testId },
    });

    revalidatePath("/dashboard/lms/tests");
    revalidatePath("/dashboard/lms");
    return { success: true };
  } catch (err) {
    console.error("deleteTestAction error:", err);
    return { success: false, error: "Ошибка при удалении теста" };
  }
}

function evaluateQuestionAutoPoints(
  q: { id: string; type: string; correctAnswer: string; points: number },
  userAns: unknown
): { isCorrect: boolean; isPartial: boolean; pointsAwarded: number } {
  const qPoints = q.points || 1;
  const qType = (q.type || "SINGLE").toUpperCase();
  let isCorrect = false;
  let isPartial = false;
  let pointsAwarded = 0;

  if (userAns === undefined || userAns === null || !String(userAns).trim()) {
    return { isCorrect: false, isPartial: false, pointsAwarded: 0 };
  }

  if (qType === "MULTIPLE") {
    try {
      const correctArr: string[] = JSON.parse(q.correctAnswer).map((s: string) => s.trim().toLowerCase());
      const userArr: string[] = typeof userAns === "string" && userAns ? JSON.parse(userAns).map((s: string) => s.trim().toLowerCase()) : [];
      if (correctArr.length > 0 && Array.isArray(userArr)) {
        let correctMatches = 0;
        let wrongSelections = 0;
        userArr.forEach((opt) => {
          if (correctArr.includes(opt)) correctMatches++;
          else wrongSelections++;
        });
        const ratio = Math.max(0, (correctMatches - wrongSelections) / correctArr.length);
        pointsAwarded = Math.round(ratio * qPoints * 100) / 100;
        if (ratio === 1) isCorrect = true;
        else if (ratio > 0) isPartial = true;
      }
    } catch {
      isCorrect = String(userAns).trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
      pointsAwarded = isCorrect ? qPoints : 0;
    }
  } else if (qType === "MATCHING") {
    try {
      const correctPairs: Record<string, string> = JSON.parse(q.correctAnswer);
      const studentPairs: Record<string, string> = typeof userAns === "string" && userAns ? JSON.parse(userAns) : {};
      const keys = Object.keys(correctPairs);
      if (keys.length > 0) {
        let matched = 0;
        keys.forEach((k) => {
          if (studentPairs[k] && studentPairs[k].trim().toLowerCase() === correctPairs[k].trim().toLowerCase()) {
            matched++;
          }
        });
        const ratio = matched / keys.length;
        pointsAwarded = Math.round(ratio * qPoints * 100) / 100;
        if (ratio === 1) isCorrect = true;
        else if (ratio > 0) isPartial = true;
      }
    } catch {}
  } else if (qType === "NUMERICAL") {
    try {
      let targetVal = 0;
      let tolerance = 0;
      try {
        const parsed = JSON.parse(q.correctAnswer);
        targetVal = Number(parsed.value ?? parsed.val ?? parsed);
        tolerance = Number(parsed.tolerance ?? 0);
      } catch {
        targetVal = Number(q.correctAnswer.replace(",", "."));
      }
      const studentVal = Number(String(userAns).replace(",", "."));
      if (!isNaN(studentVal) && !isNaN(targetVal)) {
        if (Math.abs(studentVal - targetVal) <= (tolerance || 0.0001)) {
          isCorrect = true;
          pointsAwarded = qPoints;
        }
      }
    } catch {}
  } else if (qType === "ORDERING" || qType === "BLANKS") {
    try {
      const correctArr: string[] = JSON.parse(q.correctAnswer);
      const userArr: string[] = typeof userAns === "string" && userAns ? JSON.parse(userAns) : [];
      isCorrect =
        Array.isArray(correctArr) &&
        Array.isArray(userArr) &&
        JSON.stringify(correctArr) === JSON.stringify(userArr);
      pointsAwarded = isCorrect ? qPoints : 0;
    } catch {
      isCorrect = false;
    }
  } else {
    isCorrect = String(userAns).trim().toLowerCase() === q.correctAnswer.trim().toLowerCase();
    pointsAwarded = isCorrect ? qPoints : 0;
  }

  return { isCorrect, isPartial, pointsAwarded };
}

function evaluateQuestionWithManual(
  q: { id: string; type: string; correctAnswer: string; points: number },
  userAns: unknown,
  manualGrades?: Record<string, number>
): { isCorrect: boolean; isPartial: boolean; pointsAwarded: number; isManuallyGraded?: boolean } {
  const qPoints = q.points || 1;
  const manualVal = manualGrades?.[q.id];
  if (typeof manualVal === "number" && Number.isFinite(manualVal)) {
    const clamped = Math.round(Math.max(0, Math.min(qPoints, manualVal)) * 100) / 100;
    return {
      pointsAwarded: clamped,
      isCorrect: clamped >= qPoints,
      isPartial: clamped > 0 && clamped < qPoints,
      isManuallyGraded: true,
    };
  }
  return evaluateQuestionAutoPoints(q, userAns);
}

export async function getTestResultsAction(testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для просмотра результатов" };
    }

    const test = await prisma.test.findUnique({
      where: { id: testId },
      include: {
        groupSubject: {
          include: {
            subject: true,
            teacher: true,
            group: {
              include: {
                specialty: true,
                academicYear: true,
                students: {
                  include: {
                    student: true,
                  },
                },
              },
            },
          },
        },
        questions: {
          orderBy: { order: "asc" },
        },
        submissions: {
          include: {
            student: true,
          },
          orderBy: { submittedAt: "desc" },
        },
      },
    });

    if (!test) {
      return { success: false, error: "Тест не найден" };
    }

    const totalMaxPoints = test.questions.reduce((sum: number, q: { points: number }) => sum + (q.points || 1), 0);

    // Get all enrolled students in this group
    const enrolledStudentsMap = new Map<string, string>();
    test.groupSubject.group.students.forEach((gs: { student: { id: string; name: string | null } }) => {
      if (gs.student) {
        enrolledStudentsMap.set(gs.student.id, gs.student.name || "Студент");
      }
    });

    // Also include any student who submitted (even if not in current group list)
    test.submissions.forEach((sub: { student: { id: string; name: string | null }; studentId: string }) => {
      if (sub.student && !enrolledStudentsMap.has(sub.student.id)) {
        enrolledStudentsMap.set(sub.student.id, sub.student.name || "Студент");
      }
    });

    const submissionsByStudent = new Map<string, (typeof test.submissions)[0]>();
    test.submissions.forEach((sub: (typeof test.submissions)[0]) => {
      if (!submissionsByStudent.has(sub.studentId)) {
        submissionsByStudent.set(sub.studentId, sub);
      }
    });

    const studentsResults = Array.from(enrolledStudentsMap.entries()).map(([studentId, studentName]) => {
      const sub = submissionsByStudent.get(studentId);
      if (!sub) {
        return {
          studentId,
          studentName,
          submissionId: null,
          hasSubmitted: false,
          score: 0,
          maxScore: totalMaxPoints,
          percent: 0,
          submittedAt: null,
          tabSwitches: 0,
          answersMap: {} as Record<string, { answer: string; isCorrect: boolean; isPartial?: boolean; pointsAwarded: number }>,
        };
      }

      let parsedUserAnswers: Record<string, unknown> = {};
      try {
        parsedUserAnswers = JSON.parse(sub.answers || "{}");
      } catch {
        parsedUserAnswers = {};
      }

      const tabSwitches = Number(parsedUserAnswers._tabSwitches || 0);
      const manualGrades = (
        parsedUserAnswers._manualGrades && typeof parsedUserAnswers._manualGrades === "object"
          ? parsedUserAnswers._manualGrades
          : {}
      ) as Record<string, number>;

      const answersMap: Record<
        string,
        { answer: string; isCorrect: boolean; isPartial?: boolean; pointsAwarded: number; isManuallyGraded?: boolean }
      > = {};
      const nonMetaKeys = Object.keys(parsedUserAnswers).filter((k) => !k.startsWith('_')).sort();

      test.questions.forEach((q: { id: string; type: string; correctAnswer: string; points: number }, qIdx: number) => {
        let userAns = parsedUserAnswers[q.id];
        if (userAns === undefined) {
          if (nonMetaKeys[qIdx] && parsedUserAnswers[nonMetaKeys[qIdx]] !== undefined) {
            userAns = parsedUserAnswers[nonMetaKeys[qIdx]];
          } else {
            userAns = "";
          }
        }
        const evaluated = evaluateQuestionWithManual(q, userAns, manualGrades);

        answersMap[q.id] = {
          answer: typeof userAns === "object" ? JSON.stringify(userAns) : String(userAns),
          isCorrect: evaluated.isCorrect,
          isPartial: evaluated.isPartial,
          pointsAwarded: evaluated.pointsAwarded,
          isManuallyGraded: evaluated.isManuallyGraded,
        };
      });

      const maxScore = sub.maxScore || totalMaxPoints || 1;
      const percent = Math.round((sub.score / maxScore) * 100);

      return {
        studentId,
        studentName,
        submissionId: sub.id,
        hasSubmitted: true,
        score: sub.score,
        maxScore,
        percent,
        submittedAt: sub.submittedAt.toISOString(),
        tabSwitches,
        answersMap,
      };
    });

    // Sort students by name alphabetically
    studentsResults.sort((a, b) => a.studentName.localeCompare(b.studentName, "ru"));

    // Calculate aggregated question stats
    const submittedResults = studentsResults.filter((s) => s.hasSubmitted);
    const submittedCount = submittedResults.length;

    const questionStats = test.questions.map((q: (typeof test.questions)[number], idx: number) => {
      let fullCorrectCount = 0;
      let partialCount = 0;
      let wrongCount = 0;
      let totalEarned = 0;
      const qPoints = q.points || 1;

      submittedResults.forEach((s) => {
        const a = s.answersMap[q.id];
        if (a) {
          if (a.isCorrect) fullCorrectCount++;
          else if (a.isPartial) partialCount++;
          else wrongCount++;
          totalEarned += a.pointsAwarded;
        } else {
          wrongCount++;
        }
      });

      const maxPossibleForQ = submittedCount * qPoints;
      const accuracyPercent =
        maxPossibleForQ > 0 ? Math.round((totalEarned / maxPossibleForQ) * 100) : 0;

      return {
        questionId: q.id,
        questionNumber: idx + 1,
        questionText: q.questionText,
        type: q.type,
        points: qPoints,
        fullCorrectCount,
        partialCount,
        wrongCount,
        accuracyPercent,
      };
    });

    // Analytics summary
    const scores = submittedResults.map((s) => s.percent).sort((a, b) => a - b);
    const avgPercent = submittedCount > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / submittedCount) : 0;
    const medianPercent =
      scores.length === 0
        ? 0
        : scores.length % 2 === 1
          ? scores[Math.floor(scores.length / 2)]
          : Math.round((scores[scores.length / 2 - 1] + scores[scores.length / 2]) / 2);

    const sortedByAccuracy = [...questionStats].sort((a, b) => a.accuracyPercent - b.accuracyPercent);
    const hardestQuestion = sortedByAccuracy.length > 0 ? sortedByAccuracy[0] : null;
    const easiestQuestion = sortedByAccuracy.length > 0 ? sortedByAccuracy[sortedByAccuracy.length - 1] : null;

    const scoreDistribution = [
      { range: "0–39%", label: "Неуд (0–39%)", count: submittedResults.filter((s) => s.percent < 40).length, fill: "var(--chart-5)" },
      { range: "40–59%", label: "Удовл (40–59%)", count: submittedResults.filter((s) => s.percent >= 40 && s.percent < 60).length, fill: "var(--chart-3)" },
      { range: "60–79%", label: "Хор (60–79%)", count: submittedResults.filter((s) => s.percent >= 60 && s.percent < 80).length, fill: "var(--chart-2)" },
      { range: "80–100%", label: "Отл (80–100%)", count: submittedResults.filter((s) => s.percent >= 80).length, fill: "var(--chart-1)" },
    ];

    const { description: cleanDesc, customSubject } = parseTestDescription(test.description);

    return {
      success: true,
      test: {
        id: test.id,
        title: test.title,
        description: cleanDesc || "",
        groupName: test.groupSubject.group.name,
        subjectName: customSubject || test.groupSubject.subject.name,
        teacherName: test.groupSubject.teacher?.name || "Преподаватель",
        specialtyName: test.groupSubject.group.specialty?.name || "",
        academicYear: test.groupSubject.group.academicYear?.name || "2026-2027",
        timeLimit: test.timeLimit,
        totalMaxPoints,
      },
      questions: test.questions.map((q: (typeof test.questions)[number]) => {
        let opts: QuestionOptionItem[] = [];
        try {
          opts = JSON.parse(q.options);
        } catch {
          opts = [];
        }
        return {
          id: q.id,
          type: q.type,
          questionText: q.questionText,
          options: opts,
          correctAnswer: q.correctAnswer,
          points: q.points,
        };
      }),
      studentsResults,
      analytics: {
        totalEnrolled: studentsResults.length,
        submittedCount,
        avgPercent,
        medianPercent,
        highestPercent: scores.length > 0 ? Math.max(...scores) : 0,
        lowestPercent: scores.length > 0 ? Math.min(...scores) : 0,
        hardestQuestion,
        easiestQuestion,
        scoreDistribution,
      },
      questionStats,
    };
  } catch (err) {
    console.error("getTestResultsAction error:", err);
    return { success: false, error: "Ошибка при получении результатов теста" };
  }
}

/**
 * Manually adjust points for a specific question in a student's test submission
 * and recalculate the total submission score.
 */
export async function gradeTestQuestionManuallyAction(data: {
  testId: string;
  submissionId: string;
  questionId: string;
  pointsAwarded: number;
}) {
  try {
    const session = await auth();
    const role = session?.user?.role;
    if (
      !session?.user?.id ||
      (role !== "ADMIN" && role !== "ADMINISTRATION" && role !== "TEACHER")
    ) {
      return { success: false, error: "Недостаточно прав для проверки теста" };
    }

    const submission = await prisma.testSubmission.findUnique({
      where: { id: data.submissionId },
      include: {
        test: {
          include: {
            questions: { orderBy: { order: "asc" } },
          },
        },
      },
    });

    if (!submission || submission.testId !== data.testId) {
      return { success: false, error: "Попытка прохождения теста не найдена" };
    }

    const targetQuestion = submission.test.questions.find(
      (q) => q.id === data.questionId
    );
    if (!targetQuestion) {
      return { success: false, error: "Вопрос не найден" };
    }

    const maxQuestionPoints = targetQuestion.points || 1;
    const clampedPoints =
      Math.round(
        Math.max(0, Math.min(maxQuestionPoints, Number(data.pointsAwarded) || 0)) * 100
      ) / 100;

    let parsedUserAnswers: Record<string, unknown> = {};
    try {
      parsedUserAnswers = JSON.parse(submission.answers || "{}");
    } catch {
      parsedUserAnswers = {};
    }

    const existingManual = (
      parsedUserAnswers._manualGrades && typeof parsedUserAnswers._manualGrades === "object"
        ? parsedUserAnswers._manualGrades
        : {}
    ) as Record<string, number>;

    const updatedManual: Record<string, number> = {
      ...existingManual,
      [data.questionId]: clampedPoints,
    };

    const nextAnswersPayload = {
      ...parsedUserAnswers,
      _manualGrades: updatedManual,
    };

    const nonMetaKeys = Object.keys(parsedUserAnswers)
      .filter((k) => !k.startsWith("_"))
      .sort();

    let newTotalScore = 0;
    submission.test.questions.forEach((q, qIdx) => {
      let userAns = parsedUserAnswers[q.id];
      if (userAns === undefined && nonMetaKeys[qIdx]) {
        userAns = parsedUserAnswers[nonMetaKeys[qIdx]];
      }
      const evaluated = evaluateQuestionWithManual(q, userAns, updatedManual);
      newTotalScore += evaluated.pointsAwarded;
    });
    newTotalScore = Math.round(newTotalScore * 100) / 100;

    await prisma.testSubmission.update({
      where: { id: submission.id },
      data: {
        answers: JSON.stringify(nextAnswersPayload),
        score: newTotalScore,
      },
    });

    revalidatePath("/dashboard/lms/tests");
    revalidatePath(`/dashboard/lms/tests/${data.testId}/results`);
    return { success: true, newTotalScore, pointsAwarded: clampedPoints };
  } catch (err) {
    console.error("gradeTestQuestionManuallyAction error:", err);
    return { success: false, error: "Не удалось сохранить оценку" };
  }
}

export async function resetTestSubmissionAction(submissionId: string, testId: string) {
  try {
    const session = await auth();
    if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для выполнения действия" };
    }

    await prisma.testSubmission.delete({
      where: { id: submissionId },
    });

    revalidatePath("/dashboard/lms/tests");
    revalidatePath(`/dashboard/lms/tests/${testId}/results`);
    return { success: true };
  } catch (err) {
    console.error("resetTestSubmissionAction error:", err);
    return { success: false, error: "Ошибка при сбросе работы студента" };
  }
}

// -------------------------------------------------------------
// 14. Copy / Duplicate Materials & Topics across Groups
// -------------------------------------------------------------

export interface CopyTargetGroupDTO {
  id: string;
  name: string;
  subjects: {
    id: string; // groupSubjectId
    subjectId: string;
    subjectName: string;
    teacherName: string;
    topics: {
      id: string;
      title: string;
      order: number;
    }[];
  }[];
}

export async function getAvailableGroupsForCopyAction(): Promise<{
  success: boolean;
  groups?: CopyTargetGroupDTO[];
  error?: string;
}> {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    if (!userId || (role !== "ADMIN" && role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для копирования материалов" };
    }

    let groupWhere: Record<string, unknown> | undefined = undefined;

    if (role === "TEACHER") {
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
      select: {
        id: true,
        name: true,
        groupSubjects: {
          select: {
            id: true,
            subjectId: true,
            subject: { select: { name: true } },
            teacher: { select: { name: true } },
            topics: {
              select: {
                id: true,
                title: true,
                order: true,
              },
              orderBy: { order: "asc" },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    });

    const formattedGroups: CopyTargetGroupDTO[] = groups.map((g) => ({
      id: g.id,
      name: g.name,
      subjects: g.groupSubjects.map((gs) => ({
        id: gs.id,
        subjectId: gs.subjectId,
        subjectName: gs.subject.name,
        teacherName: gs.teacher.name,
        topics: gs.topics.map((t) => ({
          id: t.id,
          title: t.title,
          order: t.order,
        })),
      })),
    }));

    return { success: true, groups: formattedGroups };
  } catch (err) {
    console.error("getAvailableGroupsForCopyAction error:", err);
    return { success: false, error: "Ошибка при получении списка доступных групп" };
  }
}

export interface CopyMaterialTargetItem {
  groupId: string;
  groupSubjectId: string;
  topicId?: string;
  createTopicTitle?: string;
}

export async function copyMaterialToGroupsAction(params: {
  materialId: string;
  targets: CopyMaterialTargetItem[];
}): Promise<{ success: boolean; count?: number; error?: string }> {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    if (!userId || (role !== "ADMIN" && role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для копирования материалов" };
    }

    if (!params.materialId || !params.targets || params.targets.length === 0) {
      return { success: false, error: "Выберите хотя бы одну целевую группу для копирования" };
    }

    const sourceMaterial = await prisma.material.findUnique({
      where: { id: params.materialId },
      include: {
        topic: true,
      },
    });

    if (!sourceMaterial) {
      return { success: false, error: "Исходный материал не найден" };
    }

    let copiedCount = 0;

    for (const target of params.targets) {
      if (!target.groupSubjectId) continue;

      let targetTopicId = target.topicId;

      // If specific topic not selected, find or create topic by title
      if (!targetTopicId || targetTopicId === "auto" || targetTopicId === "new") {
        const topicTitleToUse =
          target.createTopicTitle?.trim() || sourceMaterial.topic.title || "Общие материалы";

        let existingTopic = await prisma.topic.findFirst({
          where: {
            groupSubjectId: target.groupSubjectId,
            title: topicTitleToUse,
          },
        });

        if (!existingTopic) {
          existingTopic = await prisma.topic.create({
            data: {
              groupSubjectId: target.groupSubjectId,
              title: topicTitleToUse,
              description: sourceMaterial.topic.description,
              order: sourceMaterial.topic.order,
            },
          });
        }

        targetTopicId = existingTopic.id;
      }

      await prisma.material.create({
        data: {
          topicId: targetTopicId,
          authorId: userId,
          type: sourceMaterial.type,
          title: sourceMaterial.title,
          content: sourceMaterial.content,
          fileUrl: sourceMaterial.fileUrl,
          linkUrl: sourceMaterial.linkUrl,
          order: sourceMaterial.order,
          isPublished: sourceMaterial.isPublished,
        },
      });

      copiedCount++;
    }

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");

    return { success: true, count: copiedCount };
  } catch (err) {
    console.error("copyMaterialToGroupsAction error:", err);
    return { success: false, error: "Ошибка при копировании материала" };
  }
}

export async function copyTopicToGroupsAction(params: {
  topicId: string;
  targetGroupSubjectIds: string[];
  copyMaterials?: boolean;
}): Promise<{ success: boolean; copiedTopicsCount?: number; copiedMaterialsCount?: number; error?: string }> {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    if (!userId || (role !== "ADMIN" && role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для копирования главы" };
    }

    if (!params.topicId || !params.targetGroupSubjectIds || params.targetGroupSubjectIds.length === 0) {
      return { success: false, error: "Выберите хотя бы одну целевую группу/предмет" };
    }

    const sourceTopic = await prisma.topic.findUnique({
      where: { id: params.topicId },
      include: {
        materials: true,
      },
    });

    if (!sourceTopic) {
      return { success: false, error: "Исходная глава не найдена" };
    }

    const shouldCopyMaterials = params.copyMaterials !== false;
    let copiedTopicsCount = 0;
    let copiedMaterialsCount = 0;

    for (const targetGsId of params.targetGroupSubjectIds) {
      // Create new topic in target groupSubject
      const newTopic = await prisma.topic.create({
        data: {
          groupSubjectId: targetGsId,
          title: sourceTopic.title,
          description: sourceTopic.description,
          order: sourceTopic.order,
        },
      });

      copiedTopicsCount++;

      if (shouldCopyMaterials && sourceTopic.materials.length > 0) {
        await prisma.material.createMany({
          data: sourceTopic.materials.map((m) => ({
            topicId: newTopic.id,
            authorId: userId,
            type: m.type,
            title: m.title,
            content: m.content,
            fileUrl: m.fileUrl,
            linkUrl: m.linkUrl,
            order: m.order,
            isPublished: m.isPublished,
          })),
        });

        copiedMaterialsCount += sourceTopic.materials.length;
      }
    }

    revalidatePath("/dashboard/lms/materials");
    revalidatePath("/dashboard/lms/topics");
    revalidatePath("/dashboard/lms");

    return {
      success: true,
      copiedTopicsCount,
      copiedMaterialsCount,
    };
  } catch (err) {
    console.error("copyTopicToGroupsAction error:", err);
    return { success: false, error: "Ошибка при копировании главы" };
  }
}

export interface CopyTestTargetItem {
  groupId: string;
  groupSubjectId: string;
  topicId?: string;
}

export async function copyTestToGroupsAction(params: {
  testId: string;
  targets: CopyTestTargetItem[];
}): Promise<{ success: boolean; count?: number; error?: string }> {
  try {
    const session = await auth();
    const role = session?.user?.role || "STUDENT";
    const userId = session?.user?.id;

    if (!userId || (role !== "ADMIN" && role !== "TEACHER")) {
      return { success: false, error: "Недостаточно прав для копирования теста" };
    }

    if (!params.testId || !params.targets || params.targets.length === 0) {
      return { success: false, error: "Выберите хотя бы одну целевую группу/предмет" };
    }

    const sourceTest = await prisma.test.findUnique({
      where: { id: params.testId },
      include: {
        questions: {
          orderBy: { order: "asc" },
        },
      },
    });

    if (!sourceTest) {
      return { success: false, error: "Исходный тест не найден" };
    }

    let copiedCount = 0;

    for (const target of params.targets) {
      if (!target.groupSubjectId) continue;

      const createdTest = await prisma.test.create({
        data: {
          groupSubjectId: target.groupSubjectId,
          topicId: target.topicId || null,
          authorId: userId,
          title: sourceTest.title,
          description: sourceTest.description,
          timeLimit: sourceTest.timeLimit,
          shuffleQuestions: sourceTest.shuffleQuestions,
          shuffleOptions: sourceTest.shuffleOptions,
          isPublished: sourceTest.isPublished,
        },
      });

      if (sourceTest.questions.length > 0) {
        await prisma.testQuestion.createMany({
          data: sourceTest.questions.map((q) => ({
            testId: createdTest.id,
            type: q.type,
            questionText: q.questionText,
            options: q.options,
            correctAnswer: q.correctAnswer,
            points: q.points,
            order: q.order,
          })),
        });
      }

      copiedCount++;
    }

    revalidatePath("/dashboard/lms/tests");
    revalidatePath("/dashboard/lms");

    return { success: true, count: copiedCount };
  } catch (err) {
    console.error("copyTestToGroupsAction error:", err);
    return { success: false, error: "Ошибка при копировании теста" };
  }
}


