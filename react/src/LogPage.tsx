import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import {
  DISCIPLINE_LABELS, HOLD_COLORS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, HOLD_TYPES, areasFor, disciplineOf,
  formatEstimate, formatGrade, gradeScaleLabel, maxGradeFor, sectionsFor,
} from "@legacy/data/constants.js";
import { WEEKS_PER_WINDOW, formatDate, weekStart, weekWindow, weekWindowLabel } from "@legacy/utils.js";
import { api, type LogEntry, type Route } from "./api";
import { NEXT_MODE, ScatterChart, SeriesChart, TimeChart, type ChartMode } from "./charts";
import type { Discipline } from "./filters";
import { RouteDetail } from "./RouteDetail";
import { Link } from "react-router-dom";
import dayjs from "dayjs";
import { DateTimePicker } from "@mui/x-date-pickers/DateTimePicker";
import { useSession } from "./session";
import { DisciplineToggle, Dropdown } from "./ui";

// Port of js/views/climbingLog.js: the send table (filters, sorting, delete) and the stats charts.
const DISC_KEY = "matchbook_beta_discipline";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ALL_SECTIONS = [...sectionsFor("boulder"), ...sectionsFor("rope")] as { id: string; name: string }[];
const areaName = (id: string | null | undefined) => ALL_SECTIONS.find((s) => s.id === id)?.name || null;
// The live route if it still exists (so a later grade edit shows), else the snapshot taken at send time.
const dataOf = (e: LogEntry) => (e.route || e.snapshot || {}) as Partial<Route>;
const snapshotLabel = (e: LogEntry) => { const d = dataOf(e), place = areaName(d.wallSection); const base = `${d.holdColor} ${formatGrade(d.officialGrade ?? null, disciplineOf(d))}`; return place ? `${base} - ${place}` : base; };

type SortField = "completedAt" | "area" | "holdColor" | "officialGrade" | "estimatedGrade" | "holdType";
const EMPTY = { officialGrade: "", holdType: "", holdColor: "", tag: "", area: "", from: "", to: "" };

// Own log by default; with userId it shows a friend's log (read-only, no delete).
export function LogPage({ userId, title, backTo, adminPassword }: { userId?: string; title?: string; backTo?: string; adminPassword?: string } = {}) {
  const { user: me } = useSession();
  const uid = userId ?? me.id;
  const own = uid === me.id;
  const qc = useQueryClient();
  const [mode, setMode] = useState<"table" | "stats">("table");
  const [discipline, setDisc] = useState<Discipline>(() => (localStorage.getItem(DISC_KEY) === "rope" ? "rope" : "boulder"));
  const [sort, setSort] = useState<{ field: SortField; dir: "asc" | "desc" }>({ field: "completedAt", dir: "desc" });
  const [f, setF] = useState(EMPTY);
  const [expanded, setExpanded] = useState(false);
  const [openRoute, setOpenRoute] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<LogEntry | null>(null);
  const [msg, setMsg] = useState("");

  const logQ = useQuery({ queryKey: ["log", uid, !!adminPassword], queryFn: () => api.log(uid, adminPassword) });
  const all = logQ.data || [];
  const setDiscipline = (d: Discipline) => { localStorage.setItem(DISC_KEY, d); setDisc(d); setF({ ...f, officialGrade: "", area: "" }); }; // grade and area only make sense within one discipline

  const entries = useMemo(() => {
    let list = all.filter((e) => disciplineOf(dataOf(e)) === discipline);
    if (f.officialGrade !== "") list = list.filter((e) => String(dataOf(e).officialGrade) === f.officialGrade);
    if (f.holdType) list = list.filter((e) => dataOf(e).holdType === f.holdType);
    if (f.holdColor) list = list.filter((e) => dataOf(e).holdColor === f.holdColor);
    if (f.tag) list = list.filter((e) => e.topTags.some((t) => t.name === f.tag));
    if (f.area) list = list.filter((e) => dataOf(e).wallSection === f.area);
    if (f.from) list = list.filter((e) => new Date(e.completedAt).getTime() >= new Date(f.from).getTime());
    if (f.to) list = list.filter((e) => new Date(e.completedAt).getTime() <= new Date(f.to).getTime());
    const val = (e: LogEntry): string | number => {
      const d = dataOf(e);
      switch (sort.field) {
        case "area": return areaName(d.wallSection) || "—";
        case "holdColor": return d.holdColor || "";
        case "officialGrade": return d.officialGrade ?? -1;
        case "estimatedGrade": return e.estimatedGrade ?? -1;
        case "holdType": return d.holdType || "";
        default: return e.completedAt;
      }
    };
    return [...list].sort((a, b) => { const av = val(a), bv = val(b); return av < bv ? (sort.dir === "asc" ? -1 : 1) : av > bv ? (sort.dir === "asc" ? 1 : -1) : 0; });
  }, [all, discipline, f, sort]);

  const tagNames = useMemo(() => [...new Set(all.flatMap((e) => e.topTags.map((t) => t.name)))].sort(), [all]);
  const head = (label: string, field: SortField) => (
    <button type="button" className="list-sort" onClick={() => setSort((s) => (s.field === field ? { field, dir: s.dir === "asc" ? "desc" : "asc" } : { field, dir: "asc" }))}>
      {label}{sort.field === field ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}
    </button>
  );

  async function del(e: LogEntry) {
    try { await api.deleteLog(e.id); navigator.vibrate?.(60); setConfirm(null); setMsg("Send removed"); qc.invalidateQueries({ queryKey: ["log", uid] }); qc.invalidateQueries({ queryKey: ["stats", uid] }); qc.invalidateQueries({ queryKey: ["routes"] }); }
    catch (err) { setMsg((err as Error).message); setConfirm(null); }
  }

  return (
    <div className="page wide">
      <VStack gap={3}>
        <HStack gap={2} align="center" justify="between">
          <div>
            {backTo && <Link to={backTo} className="back-link">‹ Back</Link>}
            <Heading level={2}>{title ?? "Climbing Log"}</Heading>
            <Text color="secondary">{logQ.isLoading ? "Loading…" : `${entries.length} climb${entries.length === 1 ? "" : "s"} recorded`}</Text>
          </div>
          <div className="seg" role="group" aria-label="View">
            {(["table", "stats"] as const).map((m) => <button key={m} type="button" className={m === mode ? "active" : ""} aria-pressed={m === mode} onClick={() => setMode(m)}>{m === "table" ? "Table" : "Stats"}</button>)}
          </div>
        </HStack>
        <DisciplineToggle centered value={discipline} onChange={setDiscipline} />
        {msg && <Text color="secondary" role="status">{msg}</Text>}
        {logQ.isError && <Text color="secondary">Couldn't load your log.</Text>}

        {mode === "table" ? (
          <>
            <div className="filters-bar">
              <Dropdown title="Grade" none="Clear" placeholder="Grade" value={f.officialGrade} onChange={(v) => setF({ ...f, officialGrade: v })}
                options={Array.from({ length: maxGradeFor(discipline) + 1 }, (_, g) => ({ value: String(g), label: gradeScaleLabel(g, discipline) }))} />
              <Dropdown title="Hold type" none="Clear" placeholder="Hold Type" value={f.holdType} onChange={(v) => setF({ ...f, holdType: v })} options={HOLD_TYPES.map((h: string) => ({ value: h, label: h }))} />
              <Dropdown title={`${discipline === "rope" ? "Tape" : "Hold"} color`} none="Clear" placeholder={`${discipline === "rope" ? "Tape" : "Hold"} Color`} value={f.holdColor} onChange={(v) => setF({ ...f, holdColor: v })} options={HOLD_COLORS.map((c: string) => ({ value: c, label: c, swatch: { bg: HOLD_COLOR_HEX[c as keyof typeof HOLD_COLOR_HEX], fg: HOLD_COLOR_TEXT[c as keyof typeof HOLD_COLOR_TEXT] } }))} />
              <Dropdown title="Style" none="Clear" placeholder="Style" value={f.tag} onChange={(v) => setF({ ...f, tag: v })} options={tagNames.map((t) => ({ value: t, label: t }))} />
              <Dropdown title="Area" none="Clear" placeholder="Area" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={(areasFor(discipline) as { id: string; name: string }[]).map((s) => ({ value: s.id, label: s.name }))} />
              <DateTimePicker label="From" value={f.from ? dayjs(f.from) : null} maxDateTime={f.to ? dayjs(f.to) : undefined}
                onChange={(v) => setF({ ...f, from: v?.isValid() ? v.toISOString() : "" })} slotProps={{ textField: { size: "small" }, actionBar: { actions: ["clear", "accept"] } }} />
              <DateTimePicker label="To" value={f.to ? dayjs(f.to) : null} minDateTime={f.from ? dayjs(f.from) : undefined}
                onChange={(v) => setF({ ...f, to: v?.isValid() ? v.toISOString() : "" })} slotProps={{ textField: { size: "small" }, actionBar: { actions: ["clear", "accept"] } }} />
              <Button size="sm" variant="ghost" label="Clear" onClick={() => setF(EMPTY)} />
            </div>
            <section className={`list-box log-table ${expanded ? "expanded" : ""}`}>
              <div className="list-box-head">
                <Button size="sm" variant="secondary" label={expanded ? "Collapse" : "Expand"} onClick={() => setExpanded(!expanded)} />
                <h2>{DISCIPLINE_LABELS[discipline]}</h2>
                <div className="list-box-meta"><span>{entries.length} climb{entries.length === 1 ? "" : "s"}</span></div>
              </div>
              <div className="log-cols">{head("Date", "completedAt")}{head("Route", "holdColor")}{head("Area", "area")}{head("Official", "officialGrade")}{head("Community", "estimatedGrade")}{head("Hold", "holdType")}<span>Style / Tags</span><span /></div>
              {logQ.isLoading && <Spinner />}
              {!logQ.isLoading && !entries.length && <Text color="secondary" className="list-empty">No climbs match these filters.</Text>}
              {entries.map((e) => {
                const d = dataOf(e);
                return (
                  <div key={e.id} className="log-row" role="button" tabIndex={0} aria-label={snapshotLabel(e)}
                    onClick={() => e.route && setOpenRoute(e.routeId)} onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); if (e.route) setOpenRoute(e.routeId); } }}>
                    <span>{formatDate(e.completedAt)}</span>
                    <span className="list-route-cell">
                      <span className="list-bubble rope" style={{ background: HOLD_COLOR_HEX[d.holdColor as keyof typeof HOLD_COLOR_HEX], color: HOLD_COLOR_TEXT[d.holdColor as keyof typeof HOLD_COLOR_TEXT] }} title={d.holdColor}>{formatGrade(d.officialGrade ?? null, discipline)}</span>
                      {e.flash && <span title="Flashed">⚡</span>}
                      {e.project && <span className="project-tag" title="Completed as a project">PROJECT</span>}
                    </span>
                    <span className="list-hold">{areaName(d.wallSection) || "—"}{!e.route && <span className="badge-soft">retired</span>}</span>
                    <span>{formatGrade(d.officialGrade ?? null, discipline)}</span>
                    <span>{e.estimatedGrade === null ? "—" : formatEstimate(e.estimatedGrade, discipline)}</span>
                    <span className="list-hold">{d.holdType || "—"}</span>
                    <span className="list-tags">{e.topTags.map((t) => <span key={t.name} className="chip static">{t.name}</span>)}</span>
                    <span>{own && <button type="button" className="row-del" onClick={(ev) => { ev.stopPropagation(); setConfirm(e); }}>Delete</button>}</span>
                  </div>
                );
              })}
            </section>
          </>
        ) : (
          <StatsView userId={uid} adminPassword={adminPassword} discipline={discipline} entries={all} />
        )}
      </VStack>

      <RouteDetail routeId={openRoute} onClose={() => setOpenRoute(null)} onChanged={() => qc.invalidateQueries({ queryKey: ["log", uid] })} />
      <BottomSheet isOpen={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }} label="Delete send" padding={4}>
        {confirm && (
          <VStack gap={3}>
            <Heading level={2}>Delete this send?</Heading>
            <Text color="secondary">{snapshotLabel(confirm)} · {formatDate(confirm.completedAt)}</Text>
            <Button variant="primary" label="Delete" onClick={() => del(confirm)} />
            <Button variant="ghost" label="Cancel" onClick={() => setConfirm(null)} />
          </VStack>
        )}
      </BottomSheet>
    </div>
  );
}

function StatsView({ userId, adminPassword, discipline, entries }: { userId: string; adminPassword?: string; discipline: Discipline; entries: LogEntry[] }) {
  const statsQ = useQuery({ queryKey: ["stats", userId, !!adminPassword], queryFn: () => api.stats(userId, adminPassword) });
  const [modes, setModes] = useState<Record<"grade" | "est" | "area" | "style", ChartMode>>({ grade: "bar", est: "bar", area: "bar", style: "bar" });
  const [offset, setOffset] = useState(0);
  const [scatter, setScatter] = useState(false);

  if (statsQ.isLoading) return <Spinner />;
  const s = statsQ.data && (discipline === "rope" ? statsQ.data.rope : statsQ.data);
  if (!s) return <Text color="secondary">Couldn't load stats.</Text>;
  if (s.totalClimbs === 0) return <Text color="secondary">Log a {discipline === "rope" ? "rope " : ""}send to start seeing your stats.</Text>;

  const areas = Object.entries(s.areaDistribution);
  const styles = s.styleDistribution.slice(0, 8);
  const series = {
    grade: { title: "Grade Distribution", sub: "Completed climbs by official grade", labels: s.gradeDistribution.map((_, g) => gradeScaleLabel(g, discipline)), data: s.gradeDistribution, solid: true },
    est: { title: "Estimated Grade Distribution", sub: "Community estimate of routes you've climbed", labels: s.estGradeDistribution.map((_, g) => gradeScaleLabel(g, discipline)), data: s.estGradeDistribution, solid: true },
    area: { title: "Climbing Area", sub: "Climbs by wall section", labels: areas.map(([id]) => areaName(id) || id), data: areas.map(([, c]) => c), solid: false },
    style: { title: "Climbing Style Distribution", sub: "Most common highly-rated tags on your sends", labels: styles.map((x) => x.name), data: styles.map((x) => x.count), solid: false },
  } as const;

  // Weekly counts in 13-week windows; offset counts whole windows back from the one ending this week.
  const weeks = weekWindow(offset) as Date[];
  const counts = weeks.map(() => 0);
  entries.forEach((e) => { const i = Math.round(((weekStart(e.completedAt) as Date).getTime() - weeks[0].getTime()) / WEEK_MS); if (i >= 0 && i < WEEKS_PER_WINDOW) counts[i] += 1; }); // rounding absorbs a DST hour
  const earliest = entries.length ? weekStart(entries.reduce((m, e) => (e.completedAt < m ? e.completedAt : m), entries[0].completedAt)) as Date : null;
  const points = entries.filter((e) => disciplineOf(dataOf(e)) === discipline)
    .map((e) => { const d = dataOf(e); const g = d.officialGrade ?? d.communityGrade; return { x: new Date(e.completedAt).getTime(), y: g == null ? null : discipline === "rope" ? Math.round(g) : g }; })
    .filter((p): p is { x: number; y: number } => p.y !== null && !Number.isNaN(p.x));

  return (
    <VStack gap={3}>
      <div className="stat-tiles four">
        <div><strong>{s.totalClimbs}</strong><small>Total Climbs</small></div>
        <div><strong>{s.highestGrade === null ? "—" : formatGrade(s.highestGrade, discipline)}</strong><small>Highest Grade</small></div>
        <div><strong>{s.favoriteStyleCalculated || "—"}</strong><small>Favorite Style</small></div>
        <div><strong>{s.favoriteHoldTypeCalculated || "—"}</strong><small>Most Climbed Hold</small></div>
      </div>
      <div className="charts-grid">
        {(Object.keys(series) as (keyof typeof series)[]).map((key) => {
          const c = series[key];
          return (
            <div key={key} className="chart-card">
              <Button size="sm" variant="secondary" label={modes[key] === "bar" ? "Radar" : modes[key] === "radar" ? "Pie" : "Bar"} onClick={() => setModes({ ...modes, [key]: NEXT_MODE[modes[key]] })} />
              <Heading level={3}>{c.title}</Heading><Text color="secondary">{c.sub}</Text>
              <div className="chart-box">{c.data.length ? <SeriesChart mode={modes[key]} labels={[...c.labels]} data={[...c.data]} solid={c.solid} /> : <Text color="secondary">No data yet</Text>}</div>
            </div>
          );
        })}
        <div className="chart-card wide">
          <HStack gap={1} justify="end">
            <Button size="sm" variant={scatter ? "primary" : "secondary"} label="Scatter" onClick={() => setScatter(!scatter)} />
            {!scatter && <>
              <Button size="sm" variant="secondary" label="‹" isIconOnly icon={<span>‹</span>} isDisabled={!earliest || weeks[0] <= earliest} onClick={() => setOffset(offset + 1)} />
              <Button size="sm" variant="secondary" label="›" isIconOnly icon={<span>›</span>} isDisabled={offset === 0} onClick={() => setOffset(offset - 1)} />
            </>}
          </HStack>
          <Heading level={3}>Climbs Over Time</Heading>
          <Text color="secondary">{scatter ? "Every logged send · grade over time" : `Sends per week · ${weekWindowLabel(weeks)}`}</Text>
          <div className="chart-box">
            {scatter
              ? (points.length ? <ScatterChart points={points} maxGrade={maxGradeFor(discipline)} gradeLabel={(g) => gradeScaleLabel(g, discipline)} rope={discipline === "rope"} /> : <Text color="secondary">No graded sends yet</Text>)
              : <TimeChart labels={weeks.map((w) => `${w.getMonth() + 1}/${w.getDate()}`)} data={counts} />}
          </div>
        </div>
      </div>
    </VStack>
  );
}
