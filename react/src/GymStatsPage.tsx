import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { HOLD_TYPES, areaOf, areasFor, disciplineOf, formatGrade, gradeScaleLabel, maxGradeFor } from "@legacy/data/constants.js";
import { api, type Route } from "./api";
import { SeriesChart } from "./charts";
import type { Discipline } from "./filters";
import { useSession } from "./session";
import { DisciplineToggle } from "./ui";

// Port of js/views/gymStats.js: what's on the walls now and everything ever set, each with a grade chart
// (official or community estimate) and a distribution chart (hold type, area or tags).
const DISC_KEY = "matchbook_beta_discipline";
type R = Route & { tagNames?: string[] };
type Kind = "hold" | "area" | "tags";
const KINDS: Record<Kind, string> = { hold: "Hold type", area: "Area", tags: "Tags" };

function Tally({ title, routes, discipline, tagNames, note }: { title: string; routes: R[]; discipline: Discipline; tagNames: Map<string, string>; note?: string }) {
  const [grade, setGrade] = useState<"official" | "estimated">("official");
  const [kind, setKind] = useState<Kind>("hold");
  const sends = routes.reduce((n, r) => n + (r.finishes || 0), 0);
  const graded = routes.filter((r) => r.officialGrade != null);
  const avg = graded.length ? graded.reduce((n, r) => n + (r.officialGrade as number), 0) / graded.length : null;

  const gradeData = useMemo(() => {
    const max = maxGradeFor(discipline), counts = Array(max + 1).fill(0);
    routes.forEach((r) => { const v = grade === "official" ? r.officialGrade : r.communityGrade; if (v != null) counts[Math.max(0, Math.min(max, Math.round(v)))]++; });
    return { labels: counts.map((_, g) => gradeScaleLabel(g, discipline)) as string[], data: counts as number[] };
  }, [routes, grade, discipline]);

  const dist = useMemo(() => {
    const tally = (labels: string[], keys: (r: R) => (string | undefined)[]) => {
      const c = new Map(labels.map((l) => [l, 0]));
      routes.forEach((r) => keys(r).forEach((k) => k !== undefined && c.has(k) && c.set(k, (c.get(k) as number) + 1)));
      return c;
    };
    if (kind === "hold") { const c = tally(HOLD_TYPES, (r) => (r.holdTypes?.length ? r.holdTypes : [r.holdType])); return { labels: [...c.keys()], data: [...c.values()] }; }
    if (kind === "area") {
      const sections = areasFor(discipline) as { id: string; name: string }[], names = new Map(sections.map((s) => [s.id, s.name]));
      const c = tally(sections.map((s) => s.name), (r) => [names.get(r.mapX == null ? (r as { wallSection?: string }).wallSection ?? "" : (areaOf(r) as string | null) ?? "")]);
      return { labels: [...c.keys()], data: [...c.values()] };
    }
    const tagsOf = (r: R) => r.tagNames || (r.tags || []).map((id) => tagNames.get(id)).filter(Boolean) as string[];
    const c = tally([...new Set(routes.flatMap(tagsOf))], tagsOf);
    const top = [...c.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 12);
    return { labels: top.map(([n]) => n), data: top.map(([, n]) => n) };
  }, [routes, kind, discipline, tagNames]);

  return (
    <section className="gs-section">
      <Heading level={2}>{title}</Heading>
      {note && <Text color="secondary">{note}</Text>}
      <div className="stat-tiles">
        <div><strong>{routes.length}</strong><small>Routes</small></div>
        <div><strong>{sends}</strong><small>Sends</small></div>
        <div><strong>{avg === null ? "—" : formatGrade(Math.round(avg * 10) / 10, discipline)}</strong><small>Avg Grade</small></div>
      </div>
      <div className="charts-grid">
        <div className="chart-card">
          <div className="seg" role="group" aria-label="Grade type">
            {(["official", "estimated"] as const).map((k) => <button key={k} type="button" className={k === grade ? "active" : ""} aria-pressed={k === grade} onClick={() => setGrade(k)}>{k === "official" ? "Official" : "Estimated"}</button>)}
          </div>
          <Heading level={3}>Grade Distribution</Heading>
          <div className="chart-box"><SeriesChart mode="bar" labels={gradeData.labels} data={gradeData.data} solid /></div>
        </div>
        <div className="chart-card">
          <div className="seg" role="group" aria-label="Distribution by">
            {(Object.keys(KINDS) as Kind[]).map((k) => <button key={k} type="button" className={k === kind ? "active" : ""} aria-pressed={k === kind} onClick={() => setKind(k)}>{KINDS[k]}</button>)}
          </div>
          <Heading level={3}>{KINDS[kind]} Distribution</Heading>
          <div className="chart-box">{dist.labels.length ? <SeriesChart mode="bar" labels={dist.labels} data={dist.data} /> : <Text color="secondary">Nothing to show yet</Text>}</div>
        </div>
      </div>
    </section>
  );
}

export function GymStatsPage() {
  const { gymId } = useSession();
  const [discipline, setDisc] = useState<Discipline>(() => (localStorage.getItem(DISC_KEY) === "rope" ? "rope" : "boulder"));
  const setDiscipline = (d: Discipline) => { localStorage.setItem(DISC_KEY, d); setDisc(d); };
  const routesQ = useQuery({ queryKey: ["routes", gymId], queryFn: () => api.routes(gymId) });
  const histQ = useQuery({ queryKey: ["route-history", gymId], queryFn: () => api.routeHistory(gymId) });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: api.tags });
  const tagNames = useMemo(() => new Map((tagsQ.data || []).map((t) => [t.id, t.name])), [tagsQ.data]);
  const now = useMemo(() => (routesQ.data || []).filter((r) => disciplineOf(r) === discipline), [routesQ.data, discipline]);
  const all = useMemo(() => [...(routesQ.data || []), ...(histQ.data || [])].filter((r) => disciplineOf(r) === discipline), [routesQ.data, histQ.data, discipline]);

  return (
    <div className="page gym-stats">
      <div className="gs-head-row">
        <div><Heading level={1}>Gym Stats</Heading><Text color="secondary">{routesQ.isLoading ? "Loading…" : `${now.length} up now · ${all.length} set all time`}</Text></div>
        <Link to="/map" className="tool" aria-label="Back to the map" title="Map">←</Link>
      </div>
      <DisciplineToggle centered value={discipline} onChange={setDiscipline} />
      {routesQ.isError && <Text color="secondary">Couldn't load the gym's routes.</Text>}
      {routesQ.data && <>
        <Tally key={`now-${discipline}`} title="In the Gym Now" routes={now} discipline={discipline} tagNames={tagNames} />
        <Tally key={`all-${discipline}`} title="All Time" routes={all} discipline={discipline} tagNames={tagNames} note={`Routes up now plus ${all.length - now.length} retired. Older retired routes were rebuilt from the send log, so only ones someone sent are counted (no tags or estimates).`} />
      </>}
    </div>
  );
}
