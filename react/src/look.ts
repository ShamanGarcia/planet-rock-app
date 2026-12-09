import { MAGMA_11, HOLD_COLOR_HEX, WALL_SECTIONS, ROPE_SECTIONS, formatGrade, maxGradeFor, disciplineOf, gradeScaleLabel, formatRopeGrade } from "@legacy/data/constants.js";
import { clamp } from "@legacy/utils.js";
import type { ReelItem, Route } from "./api";

// How a route is drawn (map marker and list bubble): hold color and grade, or a magma heatmap color.
export type Heat = null | "completed" | "difficulty";
const HEAT_NO_DATA = "#6b6f76";

function magma(valueIndex: number) {
  const idx = clamp(Math.round(10 - valueIndex), 0, 10);
  return { bg: MAGMA_11[idx] as string, isDark: idx < 9 };
}

// The grade as drawn: official, else the community estimate with a "?", else "?".
export function gradeLabel(r: Route) {
  const rope = disciplineOf(r) === "rope";
  return r.officialGrade !== null ? gradeScaleLabel(r.officialGrade, disciplineOf(r))
    : r.communityGrade != null ? (rope ? `${formatRopeGrade(Math.round(r.communityGrade))}?` : `${r.communityGrade.toFixed(1)}?`)
    : "?";
}

export function markerLook(r: Route, heat: Heat) {
  const rope = disciplineOf(r) === "rope";
  let bg: string = HOLD_COLOR_HEX[r.holdColor as keyof typeof HOLD_COLOR_HEX];
  let label = gradeLabel(r);
  let color: string | undefined;
  let hold: string | undefined = r.holdColor;
  if (heat === "completed") {
    const { bg: b, isDark } = magma((r.finishes || 0) / 3);
    bg = b; label = String(r.finishes || 0); color = isDark ? "#fff" : "#1b1d21"; hold = undefined;
  } else if (heat === "difficulty") {
    const v = r.officialGrade !== null ? r.officialGrade : r.communityGrade;
    const max = maxGradeFor(rope ? "rope" : "boulder");
    if (v === null || v === undefined) { bg = HEAT_NO_DATA; color = "#fff"; }
    else { const { bg: b, isDark } = magma((clamp(v, 0, max) * 10) / max); bg = b; color = isDark ? "#fff" : "#1b1d21"; }
    hold = undefined;
  }
  return { bg, label, color, hold };
}

// "V4 · Long Wall · Red": how a clip's route is named in the Clips feed and in shared-video chat cards.
export function reelRouteLabel({ route: r }: ReelItem) {
  const section = ([...WALL_SECTIONS, ...ROPE_SECTIONS] as { id: string; name: string }[]).find((s) => s.id === r.wallSection)?.name;
  return [formatGrade(r.officialGrade, r.discipline), section, r.holdColor, r.routeTitle].filter(Boolean).join(" · ");
}
