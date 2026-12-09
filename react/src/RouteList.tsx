import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { disciplineOf, findWallSectionAt, formatEstimate, routeLabel } from "@legacy/data/constants.js";
import { clamp } from "@legacy/utils.js";
import { api, type Route } from "./api";
import type { Discipline } from "./filters";
import { markerLook, type Heat } from "./look";
import { GradeSelect } from "./ui";

// Port of js/views/gymList.js: a grid of areas, then one area's routes as rows (route, grades, hold, tags).
// Swipe-to-log is replaced by check / bolt buttons on each row.
const RESET_RED_DAYS = 30;

function resetInfo(iso?: string) {
  if (!iso) return null;
  const days = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
  return { days, color: `hsl(${120 * (1 - clamp(days / RESET_RED_DAYS, 0, 1))}, 72%, 36%)` };
}

interface Props {
  sections: { id: string; name: string }[]; routes: Route[]; discipline: Discipline; heat: Heat;
  resets: Record<string, string>; completed: Set<string>; flashed: Set<string>; tagNames: Map<string, string>;
  onOpen: (id: string) => void; onChanged: () => void; onLog: (r: Route, flash: boolean) => void; onError: (m: string) => void;
}

export function RouteList({ sections, routes, discipline, heat, resets, completed, flashed, tagNames, onOpen, onChanged, onLog, onError }: Props) {
  const [areaId, setAreaId] = useState<string | null>(sections.length === 1 ? sections[0].id : null);
  const byArea = useMemo(() => {
    const m = new Map<string, Route[]>();
    for (const r of routes) {
      const sid = findWallSectionAt(r.mapX, r.mapY, discipline) as string | null;
      if (sid) m.set(sid, [...(m.get(sid) || []), r]);
    }
    // left to right along the wall, the way a climber walks it
    m.forEach((list) => list.sort((a, b) => a.mapX - b.mapX || a.mapY - b.mapY));
    return m;
  }, [routes, discipline]);

  const guard = async (fn: () => Promise<unknown>) => { try { await fn(); onChanged(); } catch (e) { onError((e as Error).message); } };
  const area = sections.find((s) => s.id === areaId);

  if (!area) {
    return (
      <div className="list-grid">
        {sections.map((s) => {
          const n = byArea.get(s.id)?.length || 0;
          return <button key={s.id} type="button" className="list-tile" onClick={() => setAreaId(s.id)}><strong>{s.name}</strong><span>{n} route{n === 1 ? "" : "s"}</span></button>;
        })}
      </div>
    );
  }

  const list = byArea.get(area.id) || [];
  const reset = resetInfo(resets[area.id]);
  return (
    <div className="list-area">
      {sections.length > 1 && <Button size="sm" variant="secondary" label="← All Areas" onClick={() => setAreaId(null)} />}
      <section className="list-box">
        <div className="list-box-head">
          <h2>{area.name}</h2>
          <div className="list-box-meta">
            <span>{list.length} route{list.length === 1 ? "" : "s"}</span>
            <span>{reset ? <><b style={{ color: reset.color }}>{reset.days}</b> day{reset.days === 1 ? "" : "s"} since reset</> : "No reset yet"}</span>
          </div>
        </div>
        <div className="list-cols"><span>Route</span><span>Official</span><span>Community</span><span>Hold</span><span>Style / Tags</span></div>
        {!list.length && <Text color="secondary" className="list-empty">No routes</Text>}
        {list.map((r) => {
          const look = markerLook(r, heat);
          const d = disciplineOf(r);
          const tags = (r.tags || []).map((id) => tagNames.get(id)).filter(Boolean).slice(0, 2) as string[];
          return (
            <div key={r.id} className="list-row" role="button" tabIndex={0} aria-label={`${routeLabel(r)}, ${r.holdType}`}
              onClick={() => onOpen(r.id)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(r.id); } }}>
              <span className="list-route-cell">
                <span className={`list-bubble ${d === "rope" ? "rope" : ""}`} style={{ background: look.bg, color: look.color }} data-hold={look.hold}>{look.label}</span>
                <span className="list-color">{r.holdColor}</span>
                {completed.has(r.id) && <span title="Completed">✓</span>}
                {flashed.has(r.id) && <span title="Flashed">⚡</span>}
              </span>
              <span onClick={(e) => e.stopPropagation()}>
                <GradeSelect discipline={d} value={r.officialGrade} none="—" label="Set official grade" onChange={(g) => guard(() => api.updateRoute(r.id, { officialGrade: g }))} />
              </span>
              <span onClick={(e) => e.stopPropagation()}>
                <select aria-label="Submit grade estimate" value="" onChange={(e) => e.target.value !== "" && guard(() => api.estimate(r.id, Number(e.target.value)))}>
                  <option value="">{r.communityGrade == null ? "—" : formatEstimate(r.communityGrade, d)}</option>
                  {Array.from({ length: d === "rope" ? 24 : 13 }, (_, g) => <option key={g} value={g}>{formatEstimate(g, d)}</option>)}
                </select>
              </span>
              <span className="list-hold">{r.holdType || "—"}</span>
              <span className="list-tags">{tags.map((t) => <span key={t} className="chip static">{t}</span>)}</span>
              <span className="list-actions" onClick={(e) => e.stopPropagation()}>
                <button type="button" aria-label="Log as completed" onClick={() => onLog(r, false)}>✓</button>
                <button type="button" aria-label="Log a flash" onClick={() => onLog(r, true)}>⚡</button>
              </span>
            </div>
          );
        })}
      </section>
    </div>
  );
}
