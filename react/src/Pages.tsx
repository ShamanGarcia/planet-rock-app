import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bar } from "react-chartjs-2";
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip } from "chart.js";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HOLD_COLOR_HEX, HOLD_COLOR_TEXT, disciplineOf, gradeScaleLabel, formatGrade } from "@legacy/data/constants.js";
import { api, type LogEntry, type Route } from "./api";
import { useSession } from "./session";

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip);

type Discipline = "boulder" | "rope";

function DisciplineToggle({ value, onChange }: { value: Discipline; onChange: (d: Discipline) => void }) {
  return (
    <div className="seg" role="group" aria-label="Climbing type">
      {(["boulder", "rope"] as Discipline[]).map((d) => (
        <button key={d} type="button" className={d === value ? "active" : ""} aria-pressed={d === value} onClick={() => onChange(d)}>
          {d === "boulder" ? "Bouldering" : "Rope"}
        </button>
      ))}
    </div>
  );
}

// What a log row shows: the live route if it still exists, else the snapshot taken when it was logged.
const dataOf = (e: LogEntry) => (e.route || e.snapshot || {}) as Partial<Route>;

export function LogPage() {
  const { user } = useSession();
  const [discipline, setDiscipline] = useState<Discipline>("boulder");
  const logQ = useQuery({ queryKey: ["log", user.id], queryFn: () => api.log(user.id) });
  const rows = useMemo(() => (logQ.data || []).filter((e) => disciplineOf(dataOf(e)) === discipline), [logQ.data, discipline]);

  return (
    <div className="page">
      <VStack gap={3}>
        <HStack gap={2} align="center" justify="between">
          <Heading level={2}>Climbing Log</Heading>
          <DisciplineToggle value={discipline} onChange={setDiscipline} />
        </HStack>
        {logQ.isLoading && <Spinner />}
        {logQ.isError && <Text color="secondary">Couldn't load your log.</Text>}
        {!logQ.isLoading && !rows.length && <Text color="secondary">No sends logged yet. Tap a route on the map and hit Log Send.</Text>}
        <ul className="log-list">
          {rows.map((e) => {
            const r = dataOf(e);
            const d = disciplineOf(r);
            return (
              <li key={e.id}>
                <span className="log-badge" style={{ background: HOLD_COLOR_HEX[r.holdColor as keyof typeof HOLD_COLOR_HEX], color: HOLD_COLOR_TEXT[r.holdColor as keyof typeof HOLD_COLOR_TEXT] }}>
                  {formatGrade(r.officialGrade ?? null, d)}
                </span>
                <span className="log-main">
                  <strong>{r.holdColor} {r.holdType}</strong>
                  <small>{r.wallSection} · {new Date(e.completedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</small>
                </span>
                {e.flash && <span className="flash-tag">Flash</span>}
              </li>
            );
          })}
        </ul>
      </VStack>
    </div>
  );
}

export function StatsPage() {
  const { user } = useSession();
  const [discipline, setDiscipline] = useState<Discipline>("boulder");
  const statsQ = useQuery({ queryKey: ["stats", user.id], queryFn: () => api.stats(user.id) });
  const s = statsQ.data ? (discipline === "rope" ? statsQ.data.rope : statsQ.data) : null;

  return (
    <div className="page">
      <VStack gap={3}>
        <HStack gap={2} align="center" justify="between">
          <Heading level={2}>Stats</Heading>
          <DisciplineToggle value={discipline} onChange={setDiscipline} />
        </HStack>
        {statsQ.isLoading && <Spinner />}
        {statsQ.isError && <Text color="secondary">Couldn't load stats.</Text>}
        {s && (
          <>
            <div className="stat-tiles">
              <div><strong>{s.totalClimbs}</strong><small>Total climbs</small></div>
              <div><strong>{s.highestGrade == null ? "–" : gradeScaleLabel(s.highestGrade, discipline)}</strong><small>Highest grade</small></div>
              <div><strong>{s.favoriteHoldTypeCalculated ?? "–"}</strong><small>Favorite hold</small></div>
            </div>
            <Heading level={3}>Climbs by grade</Heading>
            <div className="chart-box">
              <Bar
                data={{ labels: s.gradeDistribution.map((_, g) => gradeScaleLabel(g, discipline)), datasets: [{ data: s.gradeDistribution, backgroundColor: "#BF2C37", borderRadius: 4 }] }}
                options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { ticks: { maxRotation: 90, autoSkip: true } } } }}
              />
            </div>
          </>
        )}
      </VStack>
    </div>
  );
}
