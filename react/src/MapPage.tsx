import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import {
  MAGMA_11, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, aspectRatioFor, sectionsFor, sectionPolygons, maxGradeFor,
  disciplineOf, gradeScaleLabel, formatRopeGrade, formatEstimate, routeLabel, findWallSectionAt, mapOf, CAVE_ID,
} from "@legacy/data/constants.js";
import { polygonCentroid, polygonBounds, clamp } from "@legacy/utils.js";
import { api, type Route } from "./api";
import { useSession } from "./session";

// Port of js/views/gymMap.js (map slice). Same model: a fixed 1000px-wide canvas whose zones and markers are
// 0-100 percentages, moved by one CSS transform (pan, zoom, quarter-turn rotation) set straight on the DOM so a
// drag never re-renders React.

type Discipline = "boulder" | "rope";
type Heat = null | "completed" | "difficulty";
interface Section {
  id: string; name: string; points: number[][]; boulder?: boolean; labelDirs?: Record<number, number[]>;
  labelAt?: number[]; labelAlign?: string; labelWrap?: boolean; labelSmall?: boolean; hideLabel?: boolean; labelPlacement?: string;
}

const W = 1000;
const ROPE_K = 1000 / 520; // rope markers/names are scaled up to match the 1000px base (see .rope-map in app.css)
const MIN_SCALE = 0.25;
const MAX_SCALE = 3.5;
const HEAT_NO_DATA = "#6b6f76";
const DISC_KEY = "matchbook_beta_discipline";

const heightFor = (d: Discipline) => Math.round(W / aspectRatioFor(d));
const maxScaleFor = (d: Discipline) => (d === "rope" ? MAX_SCALE / ROPE_K : MAX_SCALE);
const toPoints = (pts: number[][]) => pts.map(([x, y]) => `${x},${y}`).join(" ");

function magma(valueIndex: number) {
  const idx = clamp(Math.round(10 - valueIndex), 0, 10);
  return { bg: MAGMA_11[idx] as string, isDark: idx < 9 };
}

// The grade as drawn on a marker: official, else the community estimate with a "?", else "?".
function gradeLabel(r: Route) {
  const rope = disciplineOf(r) === "rope";
  return r.officialGrade !== null ? gradeScaleLabel(r.officialGrade, disciplineOf(r))
    : r.communityGrade != null ? (rope ? `${formatRopeGrade(Math.round(r.communityGrade))}?` : `${r.communityGrade.toFixed(1)}?`)
    : "?";
}

function markerLook(r: Route, heat: Heat) {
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

function labelDir(s: Section, ox: number, oy: number, k: number): [number, number] {
  const set = k ? s.labelDirs?.[k] : undefined;
  if (set) return [set[0], set[1]];
  let [x, y] = [ox, oy];
  for (let i = 0; i < k; i++) [x, y] = [-y, x];
  return [x, y];
}

export function MapPage() {
  const { gymId, user } = useSession();
  const { routeId: focusId } = useParams();
  const qc = useQueryClient();

  const [discipline, setDisciplineState] = useState<Discipline>(() => (localStorage.getItem(DISC_KEY) === "rope" ? "rope" : "boulder"));
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [rot, setRot] = useState(0);
  const [heat, setHeat] = useState<Heat>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [flashMsg, setFlashMsg] = useState("");

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const view = useRef({ scale: 1, tx: 0, ty: 0, rot: 0 });
  const fitScale = useRef(1);
  const panMoved = useRef(false);
  const selectedRef = useRef<string | null>(null);
  const zoomedRef = useRef<string | null>(null);
  const dims = useRef({ H: heightFor(discipline), discipline });
  dims.current = { H: heightFor(discipline), discipline };
  selectedRef.current = selectedId;
  zoomedRef.current = zoomed;

  const sections = useMemo(() => sectionsFor(discipline) as unknown as Section[], [discipline]);

  const routesQ = useQuery({ queryKey: ["routes", gymId], queryFn: () => api.routes(gymId), refetchInterval: 12000 });
  const logQ = useQuery({ queryKey: ["log", user.id], queryFn: () => api.log(user.id) });
  const completed = useMemo(() => new Set((logQ.data || []).map((e) => e.routeId)), [logQ.data]);

  // Routes drawn on this floor plan; the Cave's problems only show once the Cave is open.
  const visible = useMemo(() => (routesQ.data || []).filter((r) => {
    if (mapOf(r) !== discipline) return false;
    const sid = findWallSectionAt(r.mapX, r.mapY, discipline);
    if (sid === CAVE_ID) return zoomed === CAVE_ID;
    return discipline === "rope" || !!sid;
  }), [routesQ.data, discipline, zoomed]);

  // Same order as the legacy list: areas as listed, then left to right.
  const order = useMemo(() => {
    const idx = (r: Route) => { const i = sections.findIndex((s) => s.id === findWallSectionAt(r.mapX, r.mapY, discipline)); return i < 0 ? 999 : i; };
    return [...visible].sort((a, b) => idx(a) - idx(b) || a.mapX - b.mapX || a.mapY - b.mapY);
  }, [visible, sections, discipline]);

  const selected = useMemo(() => visible.find((r) => r.id === selectedId) || null, [visible, selectedId]);

  // ---------- view transform (set on the DOM directly) ----------
  const placePreview = useCallback(() => {
    const card = previewRef.current, vp = viewportRef.current, canvas = canvasRef.current;
    const id = selectedRef.current;
    if (!card || !vp || !canvas || !id) return;
    const m = canvas.querySelector<HTMLElement>(`.route-marker[data-route-id="${id}"]`);
    if (!m) return;
    const v = vp.getBoundingClientRect(), r = m.getBoundingClientRect();
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let left = r.left + r.width / 2 - v.left - cw / 2;
    left = clamp(left, 8, Math.max(8, v.width - cw - 8));
    let top = r.top - v.top - ch - 10;
    if (top < 56) top = r.bottom - v.top + 10; // no room above: go below
    card.style.transform = `translate(${left}px, ${top}px)`;
  }, []);

  const apply = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const v = view.current, H = dims.current.H;
    c.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale}) translate(${W / 2}px, ${H / 2}px) rotate(${v.rot * 90}deg) translate(${-W / 2}px, ${-H / 2}px)`;
    c.style.setProperty("--ur", `${-v.rot * 90}deg`); // undoes the map turn so markers and names stay upright
    c.style.setProperty("--ms", clamp(Math.sqrt(fitScale.current / v.scale), 0.35, 1).toFixed(3)); // markers shrink as you zoom in
    placePreview();
  }, [placePreview]);

  // Eases a discrete change (zoom into a wall, reset, +/-); live pan/pinch never uses it.
  const animate = useCallback((fn: () => void) => {
    const c = canvasRef.current;
    c?.classList.add("animating");
    fn();
    const end = performance.now() + 450;
    const follow = () => { placePreview(); if (performance.now() < end) requestAnimationFrame(follow); };
    requestAnimationFrame(follow);
    setTimeout(() => c?.classList.remove("animating"), 400);
  }, [placePreview]);

  const turnPoint = (x: number, y: number, k = view.current.rot): [number, number] => {
    const H = dims.current.H;
    let dx = x - W / 2, dy = y - H / 2;
    for (let i = ((k % 4) + 4) % 4; i > 0; i--) [dx, dy] = [-dy, dx];
    return [W / 2 + dx, H / 2 + dy];
  };

  const fitToBounds = useCallback((box: { minX: number; maxX: number; minY: number; maxY: number }) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const pts = [[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]].map(([x, y]) => turnPoint(x, y));
    const b = { minX: Math.min(...pts.map((p) => p[0])), maxX: Math.max(...pts.map((p) => p[0])), minY: Math.min(...pts.map((p) => p[1])), maxY: Math.max(...pts.map((p) => p[1])) };
    const w = b.maxX - b.minX || 1, h = b.maxY - b.minY || 1;
    const scale = clamp(Math.min(rect.width / w, rect.height / h) * 0.85, MIN_SCALE, maxScaleFor(dims.current.discipline));
    view.current.scale = scale;
    view.current.tx = (rect.width - w * scale) / 2 - b.minX * scale;
    view.current.ty = (rect.height - h * scale) / 2 - b.minY * scale;
    apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  const fitToScreen = useCallback(() => {
    const H = dims.current.H;
    if (dims.current.discipline === "rope") fitToBounds({ minX: -0.2 * W, maxX: 1.28 * W, minY: -0.2 * H, maxY: H }); // wall names sit beside the rope plan
    else fitToBounds({ minX: 0, maxX: W, minY: 0, maxY: H });
    fitScale.current = view.current.scale;
    apply();
  }, [fitToBounds, apply]);

  const zoomTo = useCallback((sectionId: string) => {
    const s = (sectionsFor(dims.current.discipline) as unknown as Section[]).find((x) => x.id === sectionId);
    if (!s) return;
    const b = polygonBounds(s.points);
    const H = dims.current.H;
    setZoomed(sectionId);
    animate(() => fitToBounds({ minX: (b.minX / 100) * W, maxX: (b.maxX / 100) * W, minY: (b.minY / 100) * H, maxY: (b.maxY / 100) * H }));
  }, [animate, fitToBounds]);

  const backToFull = useCallback(() => { setZoomed(null); animate(fitToScreen); }, [animate, fitToScreen]);

  // Fit when the discipline changes and whenever the viewport (re)sizes while looking at the whole map.
  useLayoutEffect(() => {
    setZoomed(null); setSelectedId(null);
    fitToScreen();
  }, [discipline, fitToScreen]);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const ro = new ResizeObserver(() => { if (!zoomedRef.current) fitToScreen(); });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [fitToScreen]);
  useLayoutEffect(() => { apply(); }, [apply, selectedId, visible]);

  // Jump to a route from /map/:routeId (once its data is in).
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || focused.current === focusId || !routesQ.data) return;
    const r = routesQ.data.find((x) => x.id === focusId);
    focused.current = focusId;
    if (!r) return;
    const target = mapOf(r) as Discipline;
    if (target !== discipline) { localStorage.setItem(DISC_KEY, target); setDisciplineState(target); }
    const sid = findWallSectionAt(r.mapX, r.mapY, target);
    setTimeout(() => { if (sid) zoomTo(sid); setSelectedId(r.id); }, 50);
  }, [focusId, routesQ.data, discipline, zoomTo]);

  // ---------- pan / zoom / pinch ----------
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let dragging = false, lastX = 0, lastY = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchMid: [number, number] | null = null, pinchStartDist: number | null = null, pinchStartScale = 1;

    const zoomAt = (cx: number, cy: number, factor: number) => {
      const rect = vp.getBoundingClientRect();
      const px = cx - rect.left, py = cy - rect.top, v = view.current;
      const ns = clamp(v.scale * factor, MIN_SCALE, maxScaleFor(dims.current.discipline));
      const ratio = ns / v.scale;
      v.tx = px - ratio * (px - v.tx); v.ty = py - ratio * (py - v.ty); v.scale = ns;
      apply();
    };
    (vp as any)._zoomAt = zoomAt;

    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 0.9); };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size > 1) { dragging = false; panMoved.current = true; return; }
      dragging = true; panMoved.current = false; lastX = e.clientX; lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!dragging || pointers.size > 1) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        if (!panMoved.current) vp.setPointerCapture(e.pointerId); // capturing earlier would swallow taps on markers
        panMoved.current = true;
      }
      view.current.tx += dx; view.current.ty += dy; lastX = e.clientX; lastY = e.clientY;
      apply();
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 1) { const [p] = [...pointers.values()]; lastX = p.x; lastY = p.y; dragging = true; } else dragging = false;
      if (!pointers.size) setTimeout(() => { panMoved.current = false; }, 0);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const midX = (a.clientX + b.clientX) / 2, midY = (a.clientY + b.clientY) / 2;
      if (pinchStartDist === null) { pinchStartDist = dist; pinchStartScale = view.current.scale; pinchMid = [midX, midY]; return; }
      const rect = vp.getBoundingClientRect(), v = view.current;
      const px = midX - rect.left, py = midY - rect.top;
      const ns = clamp(pinchStartScale * (dist / pinchStartDist), MIN_SCALE, maxScaleFor(dims.current.discipline));
      const ratio = ns / v.scale;
      v.tx = px - ratio * (px - v.tx) + (midX - pinchMid![0]); v.ty = py - ratio * (py - v.ty) + (midY - pinchMid![1]);
      v.scale = ns; pinchMid = [midX, midY];
      apply();
    };
    const onTouchEnd = (e: TouchEvent) => { if (e.touches.length < 2) pinchStartDist = null; };

    vp.addEventListener("wheel", onWheel, { passive: false });
    vp.addEventListener("pointerdown", onDown);
    vp.addEventListener("pointermove", onMove);
    ["pointerup", "pointercancel", "pointerleave"].forEach((t) => vp.addEventListener(t, onUp as EventListener));
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    vp.addEventListener("touchend", onTouchEnd);
    return () => {
      vp.removeEventListener("wheel", onWheel);
      vp.removeEventListener("pointerdown", onDown);
      vp.removeEventListener("pointermove", onMove);
      ["pointerup", "pointercancel", "pointerleave"].forEach((t) => vp.removeEventListener(t, onUp as EventListener));
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("touchend", onTouchEnd);
    };
  }, [apply]);

  // ---------- actions ----------
  const setDiscipline = (d: Discipline) => {
    if (d === discipline) return;
    localStorage.setItem(DISC_KEY, d);
    setDisciplineState(d);
  };
  const zoomBy = (factor: number) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    animate(() => (viewportRef.current as any)._zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor));
  };
  const rotate = () => {
    view.current.rot++;
    setRot(view.current.rot);
    if (zoomed) zoomTo(zoomed); else animate(fitToScreen);
  };
  const step = (dir: number) => {
    const i = order.findIndex((r) => r.id === selectedId);
    if (i < 0 || order.length < 2) return;
    const next = order[(i + dir + order.length) % order.length];
    const sid = findWallSectionAt(next.mapX, next.mapY, discipline);
    setSelectedId(next.id);
    if (sid && sid !== zoomed) zoomTo(sid);
  };
  const refresh = () => { qc.invalidateQueries({ queryKey: ["routes", gymId] }); qc.invalidateQueries({ queryKey: ["log", user.id] }); };
  const logSend = async (r: Route, flash: boolean) => {
    try {
      await api.logSend(r.id, flash);
      setFlashMsg(flash ? "Flash logged" : "Send logged");
      setTimeout(() => setFlashMsg(""), 1800);
      refresh();
    } catch (err) { setFlashMsg((err as Error).message); setTimeout(() => setFlashMsg(""), 2500); }
  };

  const k = ((rot % 4) + 4) % 4;
  const H = heightFor(discipline);
  const dim = (id: string | null) => (zoomed && id !== zoomed ? "dimmed" : "");

  return (
    <div className="map-page">
      <div className="map-topbar">
        <div className="seg" role="group" aria-label="Climbing type">
          {(["boulder", "rope"] as Discipline[]).map((d) => (
            <button key={d} type="button" className={d === discipline ? "active" : ""} aria-pressed={d === discipline} onClick={() => setDiscipline(d)}>
              {d === "boulder" ? "Bouldering" : "Rope"}
            </button>
          ))}
        </div>
        <span className="count">{routesQ.isLoading ? "Loading…" : routesQ.isError ? "Couldn't load routes" : `${visible.length} routes`}</span>
        <span className="spacer" />
        <button type="button" className={`heat ${heat === "completed" ? "active" : ""}`} aria-pressed={heat === "completed"} aria-label="Completed-climbs heatmap" onClick={() => setHeat(heat === "completed" ? null : "completed")}>✓</button>
        <button type="button" className={`heat ${heat === "difficulty" ? "active" : ""}`} aria-pressed={heat === "difficulty"} aria-label="Difficulty heatmap" onClick={() => setHeat(heat === "difficulty" ? null : "difficulty")}>{discipline === "rope" ? "5." : "V"}</button>
      </div>

      <div
        className="map-viewport"
        ref={viewportRef}
        onClick={(e) => {
          if (panMoved.current || (e.target as HTMLElement).closest(".wall-zone, .route-marker, .route-preview, button")) return;
          setSelectedId(null);
          backToFull();
        }}
      >
        <div ref={canvasRef} className={`map-canvas ${discipline === "rope" ? "rope-map" : ""}`} style={{ width: W, height: H }}>
          <svg className="floor-plan" viewBox="0 0 100 100" preserveAspectRatio="none">
            {sections.map((s) => (sectionPolygons(s) as number[][][]).map((poly, i) => (
              <polygon
                key={`${s.id}-${i}`}
                className={`wall-zone ${s.boulder ? "cave" : ""} ${dim(s.id)}`}
                points={toPoints(poly)}
                onClick={() => { if (panMoved.current) return; setSelectedId(null); if (zoomed !== s.id) zoomTo(s.id); }}
              />
            )))}
          </svg>

          {sections.filter((s) => !s.hideLabel).map((s) => {
            let left: number, top: number, ox: number, oy: number;
            if (s.labelAt) {
              [left, top] = s.labelAt; ox = s.labelAlign === "left" ? -1 : s.labelAlign === "right" ? 1 : 0; oy = 0;
            } else {
              const [cx, cy] = polygonCentroid(s.points) as [number, number];
              const b = polygonBounds(s.points), margin = 3;
              left = cx; top = b.minY - margin; ox = 0; oy = -1;
              if (s.labelPlacement === "left") { left = b.minX - margin; top = cy; ox = -1; oy = 0; }
              else if (s.labelPlacement === "bottom-right") { left = b.maxX - margin; top = b.maxY - margin; ox = -1; oy = -1; }
            }
            const [dx, dy] = labelDir(s, ox, oy, k);
            const text = s.labelAt && s.labelWrap ? s.name.split(" ").flatMap((w, i, a) => (i < a.length - 1 ? [w, <br key={i} />] : [w])) : s.name;
            return (
              <div
                key={s.id}
                className={`wall-label ${s.labelSmall ? "sm" : ""} ${s.boulder ? "cave" : ""} ${dim(s.id)}`}
                style={{ left: `${left}%`, top: `${top}%`, textAlign: s.labelAt ? (s.labelAlign === "left" ? "right" : ((s.labelAlign as any) || "center")) : "center", ["--dx" as any]: dx, ["--dy" as any]: dy }}
              >{text}</div>
            );
          })}

          {visible.map((r) => {
            const look = markerLook(r, heat);
            const rope = disciplineOf(r) === "rope";
            const done = completed.has(r.id);
            return (
              <div
                key={r.id}
                className={`route-marker ${rope ? "rope" : ""} ${done ? "completed" : ""} ${r.id === selectedId ? "selected" : ""} ${dim(findWallSectionAt(r.mapX, r.mapY, discipline))}`}
                style={{ left: `${r.mapX}%`, top: `${r.mapY}%`, background: look.bg, color: look.color }}
                data-route-id={r.id}
                data-hold={look.hold}
                role="button"
                tabIndex={0}
                aria-label={`${routeLabel(r)}, ${r.holdType}, ${done ? "completed" : "not yet completed"}`}
                onClick={() => { if (!panMoved.current) setSelectedId(r.id); }}
                onKeyDown={(e) => { if (e.key === "Enter") setSelectedId(r.id); }}
              >
                <span className="marker-grade">{look.label}</span>
              </div>
            );
          })}
        </div>

        <div className="zoom-controls">
          <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.2)}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>−</button>
          <button type="button" aria-label="Reset view" onClick={() => { setSelectedId(null); backToFull(); }}>⤢</button>
          <button type="button" aria-label="Rotate map 90 degrees" onClick={rotate}>⟳</button>
        </div>

        {heat && <div className="map-hint">{heat === "completed" ? "Color shows total completions · pale = fewest, dark = most" : "Color shows difficulty · pale = easiest, dark = hardest"}</div>}

        {selected && (
          <div className="route-preview" ref={previewRef}>
            <button type="button" className="grade-badge" style={{ background: HOLD_COLOR_HEX[selected.holdColor as keyof typeof HOLD_COLOR_HEX], color: HOLD_COLOR_TEXT[selected.holdColor as keyof typeof HOLD_COLOR_TEXT] }} aria-label="Open route details" onClick={() => setDrawerId(selected.id)}>
              <strong>{gradeLabel(selected)}</strong>
              <small>{selected.holdType}</small>
            </button>
            <VStack gap={1}>
              <HStack gap={1}>
                <Button size="sm" variant="primary" label="Log Send" onClick={() => logSend(selected, false)} />
                <Button size="sm" variant="secondary" label="Flash" onClick={() => logSend(selected, true)} />
              </HStack>
              <HStack gap={1}>
                <Button size="sm" variant="ghost" label="Previous route" isIconOnly icon={<span>‹</span>} onClick={() => step(-1)} />
                <Button size="sm" variant="ghost" label="Next route" isIconOnly icon={<span>›</span>} onClick={() => step(1)} />
                <Button size="sm" variant="ghost" label="Close" onClick={() => setSelectedId(null)} />
              </HStack>
            </VStack>
            {flashMsg && <span className="preview-msg">{flashMsg}</span>}
          </div>
        )}
      </div>

      <RouteSheet routeId={drawerId} onClose={() => setDrawerId(null)} onChanged={refresh} onLog={logSend} />
    </div>
  );
}

function RouteSheet({ routeId, onClose, onChanged, onLog }: { routeId: string | null; onClose: () => void; onChanged: () => void; onLog: (r: Route, flash: boolean) => void }) {
  const detail = useQuery({ queryKey: ["route", routeId], queryFn: () => api.routeDetail(routeId!), enabled: !!routeId });
  const d = detail.data;
  const r = d?.route;
  const rope = r ? disciplineOf(r) === "rope" : false;
  const max = maxGradeFor(rope ? "rope" : "boulder");
  const [vote, setVote] = useState<string>("");

  useEffect(() => { setVote(d?.myEstimate != null ? String(d.myEstimate) : ""); }, [d?.myEstimate, routeId]);

  return (
    <BottomSheet isOpen={!!routeId} onOpenChange={(o) => { if (!o) { onClose(); onChanged(); } }} label="Route details" padding={4}>
      {!r ? <Text color="secondary">Loading…</Text> : (
        <VStack gap={3}>
          <Heading level={2}>{routeLabel(r)}</Heading>
          <Text color="secondary">
            {r.holdType} · Community estimate: {formatEstimate(d!.communityGrade, rope ? "rope" : "boulder")} · {d!.finishes} finishes · you've sent it {d!.mySends}×
          </Text>
          {!!d!.tagDetails?.length && <Text>Tags: {d!.tagDetails.map((t) => t.name).join(", ")}</Text>}
          <label className="vote">
            <Text type="label">Your grade vote</Text>
            <select
              value={vote}
              onChange={async (e) => {
                setVote(e.target.value);
                if (e.target.value === "") return;
                await api.estimate(r.id, Number(e.target.value));
                detail.refetch();
                onChanged();
              }}
            >
              <option value="">Not voted</option>
              {Array.from({ length: max + 1 }, (_, g) => <option key={g} value={g}>{gradeScaleLabel(g, rope ? "rope" : "boulder")}</option>)}
            </select>
          </label>
          <HStack gap={2}>
            <Button variant="primary" label="Log Send" onClick={async () => { await onLog(r, false); detail.refetch(); }} />
            <Button variant="secondary" label="Flash" onClick={async () => { await onLog(r, true); detail.refetch(); }} />
          </HStack>
        </VStack>
      )}
    </BottomSheet>
  );
}
