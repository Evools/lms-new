import { auth } from "@/lib/auth";
import { getFeatureModulesAction } from "@/app/dashboard/settings/actions";
import type { FeatureModulesDTO } from "@/lib/feature-modules";
import { applyGroupModeFeatureMask } from "@/lib/group-modes";
import { isStudentCourseOnly } from "@/lib/group-modes-server";

export async function isModuleDisabled(featureKey: keyof FeatureModulesDTO): Promise<boolean> {
  const [mods, session] = await Promise.all([getFeatureModulesAction(), auth()]);
  const isCourseOnly =
    session?.user?.role === "STUDENT" && session.user.id
      ? await isStudentCourseOnly(session.user.id)
      : false;

  const effectiveMods = applyGroupModeFeatureMask(mods, isCourseOnly);

  if (featureKey === "feature_typing" || featureKey === "feature_playground" || featureKey === "feature_git") {
    return !effectiveMods.feature_interactive || !effectiveMods[featureKey];
  }
  return !effectiveMods[featureKey];
}
