/** the restaurant profile, live (settings.profile with the defaults filled in) */
import { useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { RestaurantProfile } from "@/data/posMenuTypes";
import { profileOf } from "./profile";

export function useProfile(): RestaurantProfile {
  const s = useLive("settings").data[0];
  return useMemo(() => profileOf(s), [s]);
}
