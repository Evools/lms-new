import type { FeatureModulesDTO } from "@/lib/feature-modules";

export type GroupFormatMode = "LYCEUM" | "COURSE";

export function applyGroupModeFeatureMask(
  mods: FeatureModulesDTO,
  isCourseOnlyStudent: boolean
): FeatureModulesDTO {
  if (!isCourseOnlyStudent) return mods;
  return {
    ...mods,
    feature_schedule: false,
    feature_attendance: false,
    feature_duty: false,
    feature_practice: false,
    feature_scholarship: false,
    feature_specialties: false,
  };
}
