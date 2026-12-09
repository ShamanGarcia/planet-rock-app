import { maxGradeFor, disciplineOf } from "@legacy/data/constants.js";
import type { Route } from "./api";

// Port of the filter state in js/views/gymMap.js. Each discipline keeps its own (grade sliders only mean something on one scale).
export type Discipline = "boulder" | "rope";
export interface Filters {
  gradeMin: number; gradeMax: number; estMin: number; estMax: number;
  completion: string[]; holdTypes: string[]; holdColors: string[]; tagIds: string[]; climbTypes: string[];
}

export const defaultFilters = (d: Discipline): Filters => ({
  gradeMin: 0, gradeMax: maxGradeFor(d), estMin: 0, estMax: maxGradeFor(d),
  completion: [], holdTypes: [], holdColors: [], tagIds: [], climbTypes: [],
});

export function filtersActive(f: Filters, d: Discipline) {
  const max = maxGradeFor(d);
  return f.gradeMin !== 0 || f.gradeMax !== max || f.estMin !== 0 || f.estMax !== max
    || !!(f.completion.length || f.holdTypes.length || f.holdColors.length || f.tagIds.length || f.climbTypes.length);
}

export function routeMatches(f: Filters, d: Discipline, r: Route, done: Set<string>) {
  const max = maxGradeFor(d);
  if (f.climbTypes.length && !(r.climbTypes || []).some((t) => f.climbTypes.includes(t))) return false;
  const sameScale = disciplineOf(r) === d; // Cave boulders on the rope map skip the rope grade sliders
  if (sameScale && (f.gradeMin !== 0 || f.gradeMax !== max)) {
    const g = r.officialGrade ?? (r.communityGrade != null ? Math.round(r.communityGrade) : null); // an ungraded route is drawn with its estimate
    if (g === null || g < f.gradeMin || g > f.gradeMax) return false;
  }
  if (f.completion.length && !f.completion.includes(done.has(r.id) ? "completed" : "uncompleted")) return false;
  if (sameScale && (f.estMin !== 0 || f.estMax !== max)) {
    const e = r.communityGrade;
    if (e == null || e < f.estMin || e > f.estMax) return false;
  }
  if (f.holdTypes.length) {
    const types = r.holdTypes && r.holdTypes.length ? r.holdTypes : [r.holdType];
    if (!types.some((t) => f.holdTypes.includes(t))) return false;
  }
  if (f.holdColors.length && !f.holdColors.includes(r.holdColor)) return false;
  if (f.tagIds.length && !r.tags.some((t) => f.tagIds.includes(t))) return false;
  return true;
}
