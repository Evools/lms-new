"use client";

import * as React from "react";
import { NavMain, NavMainSection } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { TeamSwitcher } from "@/components/team-switcher";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  LayoutDashboard,
  Users,
  BookOpen,
  CalendarCheck,
  ClipboardList,
  Clock,
  Megaphone,
  FileText,
  BarChart3,
  GraduationCap,
  FileCheck2,
  BookMarked,
  CalendarDays,
  Building2,
  Award,
  Keyboard,
  Code,
  GitBranch,
  Image as ImageIcon,
  Trophy,
} from "lucide-react";
import { DEFAULT_FEATURE_MODULES, type FeatureModulesDTO } from "@/lib/feature-modules";

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  user: {
    id?: string;
    name: string;
    email: string;
    role: "ADMIN" | "TEACHER" | "STUDENT" | "ADMINISTRATION";
    avatar?: string | null;
  };
  featureModules?: FeatureModulesDTO;
  brandName?: string;
  academicYearLabel?: string;
}

function isUrlAllowed(url: string, mods: FeatureModulesDTO): boolean {
  if (url === "/dashboard/lms/typing") return mods.feature_interactive && mods.feature_typing;
  if (url === "/dashboard/lms/playground") return mods.feature_interactive && mods.feature_playground;
  if (url === "/dashboard/lms/git") return mods.feature_interactive && mods.feature_git;

  if (url === "/dashboard/schedule") return mods.feature_schedule;
  if (url === "/dashboard/attendance") return mods.feature_attendance;
  if (url === "/dashboard/duty") return mods.feature_duty;
  if (url === "/dashboard/practice") return mods.feature_practice;
  if (url === "/dashboard/scholarship") return mods.feature_scholarship;

  if (url === "/dashboard/assignments") return mods.feature_assignments;
  if (url === "/dashboard/rating") return mods.feature_rating;
  if (url === "/dashboard/lms/materials") return mods.feature_materials;
  if (url === "/dashboard/lms/tests") return mods.feature_tests;
  if (url === "/dashboard/subjects") return mods.feature_subjects;
  if (url === "/dashboard/specialties") return mods.feature_specialties;

  return true;
}

function applyModuleFilters(section: NavMainSection, mods: FeatureModulesDTO): NavMainSection | null {
  if (section.groupLabel === "Интерактив" && !mods.feature_interactive) {
    return null;
  }

  const items = section.items
    .map((item) => {
      if (item.items && item.items.length > 0) {
        if (item.title === "Интерактив" && !mods.feature_interactive) {
          return null;
        }
        const filteredSub = item.items.filter((sub) => isUrlAllowed(sub.url, mods));
        if (filteredSub.length === 0) return null;
        return { ...item, url: filteredSub[0].url, items: filteredSub };
      }
      return isUrlAllowed(item.url, mods) ? item : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (items.length === 0) return null;
  return { ...section, items };
}

export function AppSidebar({
  user,
  featureModules = DEFAULT_FEATURE_MODULES,
  brandName = "edu-lms.org",
  academicYearLabel = "Образовательная платформа",
  ...props
}: AppSidebarProps) {
  const role = user.role || "STUDENT";
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();

  React.useEffect(() => {
    if (isMobile) {
      setOpenMobile(false);
    }
  }, [pathname, isMobile, setOpenMobile]);

  const teams = [
    {
      name: brandName,
      logo: <GraduationCap className="h-4 w-4" />,
      plan: academicYearLabel,
    },
  ];

  const getRawNavSections = (): NavMainSection[] => {
    // 1. ADMINISTRATOR ROLE
    if (role === "ADMIN") {
      return [
        {
          groupLabel: "Обзор",
          items: [
            {
              title: "Главная панель",
              url: "/dashboard",
              icon: <LayoutDashboard className="h-4 w-4" />,
            },
            {
              title: "Объявления",
              url: "/dashboard/announcements",
              icon: <Megaphone className="h-4 w-4" />,
            },
            {
              title: "Рейтинг и XP",
              url: "/dashboard/rating",
              icon: <Trophy className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Учебный процесс",
          items: [
            {
              title: "Учебные группы",
              url: "/dashboard/groups",
              icon: <Users className="h-4 w-4" />,
            },
            {
              title: "База студентов",
              url: "/dashboard/students",
              icon: <GraduationCap className="h-4 w-4" />,
            },
            {
              title: "Расписание занятий",
              url: "/dashboard/schedule",
              icon: <CalendarDays className="h-4 w-4" />,
            },
            {
              title: "Посещаемость",
              url: "/dashboard/attendance",
              icon: <CalendarCheck className="h-4 w-4" />,
            },
            {
              title: "График дежурств",
              url: "/dashboard/duty",
              icon: <Clock className="h-4 w-4" />,
            },
            {
              title: "База практики",
              url: "/dashboard/practice",
              icon: <Building2 className="h-4 w-4" />,
            },
            {
              title: "Стипендия",
              url: "/dashboard/scholarship",
              icon: <Award className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Обучение",
          items: [
            {
              title: "Домашние задания",
              url: "/dashboard/assignments",
              icon: <ClipboardList className="h-4 w-4" />,
            },
            {
              title: "Учебные материалы",
              url: "/dashboard/lms/materials",
              icon: <BookOpen className="h-4 w-4" />,
            },
            {
              title: "Тесты и опросы",
              url: "/dashboard/lms/tests",
              icon: <FileCheck2 className="h-4 w-4" />,
            },
            {
              title: "Дисциплины",
              url: "/dashboard/subjects",
              icon: <BookMarked className="h-4 w-4" />,
            },
            {
              title: "Специальности",
              url: "/dashboard/specialties",
              icon: <GraduationCap className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Интерактив",
          items: [
            {
              title: "Тренажер печати",
              url: "/dashboard/lms/typing",
              icon: <Keyboard className="h-4 w-4" />,
            },
            {
              title: "Web-песочница",
              url: "/dashboard/lms/playground",
              icon: <Code className="h-4 w-4" />,
            },
            {
              title: "Git-симулятор",
              url: "/dashboard/lms/git",
              icon: <GitBranch className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Управление",
          items: [
            {
              title: "Аналитика & Отчёты",
              url: "/dashboard/reports",
              icon: <BarChart3 className="h-4 w-4" />,
            },
            {
              title: "Документы лицея",
              url: "/dashboard/documents",
              icon: <FileText className="h-4 w-4" />,
            },
            {
              title: "Библиотека изображений",
              url: "/dashboard/images",
              icon: <ImageIcon className="h-4 w-4" />,
            },
          ],
        },
      ];
    }

    // 2. ADMINISTRATION ROLE
    if (role === "ADMINISTRATION") {
      return [
        {
          groupLabel: "Руководство",
          items: [
            {
              title: "Сводка лицея",
              url: "/dashboard",
              icon: <LayoutDashboard className="h-4 w-4" />,
            },
            {
              title: "Документы лицея",
              url: "/dashboard/documents",
              icon: <FileText className="h-4 w-4" />,
            },
            {
              title: "Объявления",
              url: "/dashboard/announcements",
              icon: <Megaphone className="h-4 w-4" />,
            },
            {
              title: "Рейтинг и XP",
              url: "/dashboard/rating",
              icon: <Trophy className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Учебный процесс и контроль",
          items: [
            {
              title: "Аналитика & Отчёты",
              url: "/dashboard/reports",
              icon: <BarChart3 className="h-4 w-4" />,
            },
            {
              title: "Расписание занятий",
              url: "/dashboard/schedule",
              icon: <CalendarDays className="h-4 w-4" />,
            },
            {
              title: "Посещаемость пар",
              url: "/dashboard/attendance",
              icon: <CalendarCheck className="h-4 w-4" />,
            },
            {
              title: "Учебные группы",
              url: "/dashboard/groups",
              icon: <Users className="h-4 w-4" />,
            },
            {
              title: "График дежурств",
              url: "/dashboard/duty",
              icon: <Clock className="h-4 w-4" />,
            },
            {
              title: "Стипендия",
              url: "/dashboard/scholarship",
              icon: <Award className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Управление",
          items: [
            {
              title: "Библиотека изображений",
              url: "/dashboard/images",
              icon: <ImageIcon className="h-4 w-4" />,
            },
          ],
        },
      ];
    }

    // 3. TEACHER ROLE
    if (role === "TEACHER") {
      return [
        {
          groupLabel: "Обзор",
          items: [
            {
              title: "Главная",
              url: "/dashboard",
              icon: <LayoutDashboard className="h-4 w-4" />,
            },
            {
              title: "Объявления",
              url: "/dashboard/announcements",
              icon: <Megaphone className="h-4 w-4" />,
            },
            {
              title: "Рейтинг и XP",
              url: "/dashboard/rating",
              icon: <Trophy className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Учебный процесс",
          items: [
            {
              title: "Учебные группы",
              url: "/dashboard/groups",
              icon: <Users className="h-4 w-4" />,
            },
            {
              title: "Расписание занятий",
              url: "/dashboard/schedule",
              icon: <CalendarDays className="h-4 w-4" />,
            },
            {
              title: "Посещаемость пар",
              url: "/dashboard/attendance",
              icon: <CalendarCheck className="h-4 w-4" />,
            },
            {
              title: "График дежурств",
              url: "/dashboard/duty",
              icon: <Clock className="h-4 w-4" />,
            },
            {
              title: "База практики",
              url: "/dashboard/practice",
              icon: <Building2 className="h-4 w-4" />,
            },
            {
              title: "Стипендия",
              url: "/dashboard/scholarship",
              icon: <Award className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Обучение",
          items: [
            {
              title: "Проверка заданий",
              url: "/dashboard/assignments",
              icon: <ClipboardList className="h-4 w-4" />,
            },
            {
              title: "Учебные материалы",
              url: "/dashboard/lms/materials",
              icon: <BookOpen className="h-4 w-4" />,
            },
            {
              title: "Тесты и опросы",
              url: "/dashboard/lms/tests",
              icon: <FileCheck2 className="h-4 w-4" />,
            },
            {
              title: "Дисциплины",
              url: "/dashboard/subjects",
              icon: <BookMarked className="h-4 w-4" />,
            },
            {
              title: "Специальности",
              url: "/dashboard/specialties",
              icon: <GraduationCap className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Интерактив",
          items: [
            {
              title: "Тренажер печати",
              url: "/dashboard/lms/typing",
              icon: <Keyboard className="h-4 w-4" />,
            },
            {
              title: "Web-песочница",
              url: "/dashboard/lms/playground",
              icon: <Code className="h-4 w-4" />,
            },
            {
              title: "Git-симулятор",
              url: "/dashboard/lms/git",
              icon: <GitBranch className="h-4 w-4" />,
            },
          ],
        },
        {
          groupLabel: "Управление",
          items: [
            {
              title: "Документы лицея",
              url: "/dashboard/documents",
              icon: <FileText className="h-4 w-4" />,
            },
            {
              title: "Библиотека изображений",
              url: "/dashboard/images",
              icon: <ImageIcon className="h-4 w-4" />,
            },
          ],
        },
      ];
    }

    // 4. STUDENT ROLE
    const studentPortfolioUrl = user.id ? `/dashboard/students/${user.id}` : "/dashboard/profile";
    return [
      {
        groupLabel: "Обзор",
        items: [
          {
            title: "Главная",
            url: "/dashboard",
            icon: <LayoutDashboard className="h-4 w-4" />,
          },
          {
            title: "Объявления",
            url: "/dashboard/announcements",
            icon: <Megaphone className="h-4 w-4" />,
          },
          {
            title: "Рейтинг и XP",
            url: "/dashboard/rating",
            icon: <Trophy className="h-4 w-4" />,
          },
        ],
      },
      {
        groupLabel: "Моё обучение",
        items: [
          {
            title: "Мои задания",
            url: "/dashboard/assignments",
            icon: <ClipboardList className="h-4 w-4" />,
          },
          {
            title: "Учебные материалы",
            url: "/dashboard/lms/materials",
            icon: <BookOpen className="h-4 w-4" />,
          },
          {
            title: "Тесты & Опросы",
            url: "/dashboard/lms/tests",
            icon: <FileCheck2 className="h-4 w-4" />,
          },
          {
            title: "Зачётка и портфолио",
            url: studentPortfolioUrl,
            icon: <Award className="h-4 w-4" />,
          },
          {
            title: "Памятка по практике",
            url: "/dashboard/practice",
            icon: <FileText className="h-4 w-4" />,
          },
        ],
      },
      {
        groupLabel: "Интерактив",
        items: [
          {
            title: "Тренажер печати",
            url: "/dashboard/lms/typing",
            icon: <Keyboard className="h-4 w-4" />,
          },
          {
            title: "Web-песочница",
            url: "/dashboard/lms/playground",
            icon: <Code className="h-4 w-4" />,
          },
          {
            title: "Git-симулятор",
            url: "/dashboard/lms/git",
            icon: <GitBranch className="h-4 w-4" />,
          },
        ],
      },
      {
        groupLabel: "Моя группа",
        items: [
          {
            title: "Моя группа",
            url: "/dashboard/groups",
            icon: <Users className="h-4 w-4" />,
          },
          {
            title: "Расписание занятий",
            url: "/dashboard/schedule",
            icon: <CalendarDays className="h-4 w-4" />,
          },
          {
            title: "Посещаемость",
            url: "/dashboard/attendance",
            icon: <CalendarCheck className="h-4 w-4" />,
          },
          {
            title: "График дежурств",
            url: "/dashboard/duty",
            icon: <Clock className="h-4 w-4" />,
          },
        ],
      },
    ];
  };

  const getNavSections = (): NavMainSection[] => {
    const rawSections = getRawNavSections();
    const mods = featureModules || DEFAULT_FEATURE_MODULES;
    return rawSections
      .map((sec) => applyModuleFilters(sec, mods))
      .filter((sec): sec is NavMainSection => sec !== null);
  };

  return (
    <Sidebar collapsible="icon" className="border-r border-border/80 bg-sidebar" {...props}>
      <SidebarHeader className="h-14 border-b px-2 flex items-center justify-center">
        <TeamSwitcher teams={teams} />
      </SidebarHeader>
      <SidebarContent
        className="gap-0 py-2 px-2 group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:py-2"
        data-tour="sidebar-nav"
      >
        <NavMain sections={getNavSections()} />
      </SidebarContent>
      <SidebarFooter
        className="border-t p-2 group-data-[collapsible=icon]:p-2 flex justify-center"
        data-tour="sidebar-user"
      >
        <NavUser user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
