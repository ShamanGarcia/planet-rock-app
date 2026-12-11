import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Xmark, Camera } from "iconoir-react";
import { AnimatePresence, motion } from "motion/react";
import {
  HOLD_COLOR_HEX, HOLD_COLOR_TEXT, aspectRatioFor, sectionsFor, sectionPolygons,
  disciplineOf, routeLabel, findWallSectionAt, mapOf, CAVE_ID,
} from "@legacy/data/constants.js";
import { polygonCentroid, polygonBounds, clamp } from "@legacy/utils.js";
import { api, type Route } from "./api";
import { AddRouteSheet, type Placement } from "./AddRouteSheet";
import { FilterSheet } from "./FilterSheet";
import { defaultFilters, filtersActive, routeMatches, type Discipline, type Filters } from "./filters";
import { gradeLabel, markerLook, type Heat } from "./look";
import { RouteDetail } from "./RouteDetail";
import { RouteList } from "./RouteList";
import { NewsSheet, unreadNews } from "./News";
import { Px } from "./Px";
import { usePlaySendCounter } from "./SendCounter";
import { useSession } from "./session";
import { DisciplineToggle } from "./ui";
import { useAdmin } from "./admin";
import { ResetWallModal } from "./Modal";

// Port of js/views/gymMap.js. Same model: a fixed 1000px-wide canvas whose zones and markers are
// 0-100 percentages, moved by one CSS transform (pan, zoom, quarter-turn rotation) set straight on the DOM so a
// drag never re-renders React. Also here: filters, heatmaps, list view, Random Climb and add-route placement.
// Not ported: gym stats, news, and the admin-only MOVE / RESET tools.

interface Section {
  id: string; name: string; points: number[][]; boulder?: boolean; labelDirs?: Record<number, number[]>;
  labelAt?: number[]; labelAlign?: string; labelWrap?: boolean; labelSmall?: boolean; hideLabel?: boolean; labelPlacement?: string;
}

const W = 1000;
const ROPE_K = 1000 / 520; // rope markers/names are scaled up to match the 1000px base (see .rope-map in app.css)
const MIN_SCALE = 0.25;
const MAX_SCALE = 3.5;
const DISC_KEY = "matchbook_beta_discipline";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const heightFor = (d: Discipline) => Math.round(W / aspectRatioFor(d));
const maxScaleFor = (d: Discipline) => (d === "rope" ? MAX_SCALE / ROPE_K : MAX_SCALE);
const toPoints = (pts: number[][]) => pts.map(([x, y]) => `${x},${y}`).join(" ");

function labelDir(s: Section, ox: number, oy: number, k: number): [number, number] {
  const set = k ? s.labelDirs?.[k] : undefined;
  if (set) return [set[0], set[1]];
  let [x, y] = [ox, oy];
  for (let i = 0; i < k; i++) [x, y] = [-y, x];
  return [x, y];
}

const EASE_OUT = [0.32, 0.72, 0, 1] as const; // matches --ease-out in app.css

export function MapPage() {
  const { gymId, user } = useSession();
  const { routeId: focusId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const menuRef = useRef<HTMLDivElement>(null);

  const [discipline, setDisciplineState] = useState<Discipline>(() => (localStorage.getItem(DISC_KEY) === "rope" ? "rope" : "boulder"));
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [rot, setRot] = useState(0);
  const [heat, setHeat] = useState<Heat>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [viewMode, setViewMode] = useState<"map" | "list">("map");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filtersBy, setFiltersBy] = useState<Record<Discipline, Filters>>({ boulder: defaultFilters("boulder"), rope: defaultFilters("rope") });
  const [placing, setPlacing] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [newId, setNewId] = useState<string | null>(null); // yellow-ringed until any marker is tapped
  const [litId, setLitId] = useState<string | null>(null); // Random Climb's flashing marker
  const [randomRunning, setRandomRunning] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false); // the "more options" popup
  useEffect(() => { // a tap anywhere outside the popup closes it
    if (!layersOpen) return;
    const off = (e: PointerEvent) => { const t = e.target as Element; if (!menuRef.current?.contains(t) && !t.closest(".map-menu-btn")) setLayersOpen(false); };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [layersOpen]);
  const [newsOpen, setNewsOpen] = useState(false);
  const [, setNewsTick] = useState(0);
  const admin = useAdmin();
  const [moving, setMoving] = useState(false); // admin: drag routes to new spots
  const movingRef = useRef(false);
  const [resetting, setResetting] = useState(false);
  const [pvOpen, setPvOpen] = useState(false); // Log Send tapped once: Flash + camera are showing
  const [pvFlash, setPvFlash] = useState(false);
  const [pvFile, setPvFile] = useState<File | null>(null);
  const [pvBusy, setPvBusy] = useState(false);
  const [deny, setDeny] = useState(false); // shake the greyed SENT! button when tapped again
  const fileRef = useRef<HTMLInputElement>(null);
  const playCounter = usePlaySendCounter();

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const view = useRef({ scale: 1, tx: 0, ty: 0, rot: 0 });
  const fitScale = useRef(1);
  const panMoved = useRef(false);
  const selectedRef = useRef<string | null>(null);
  const pvOpenRef = useRef(false);
  const baseH = useRef(0);
  const zoomedRef = useRef<string | null>(null);
  const dims = useRef({ H: heightFor(discipline), discipline });
  dims.current = { H: heightFor(discipline), discipline };
  selectedRef.current = selectedId;
  pvOpenRef.current = pvOpen;
  movingRef.current = moving;
  zoomedRef.current = zoomed;

  const filters = filtersBy[discipline];
  const sections = useMemo(() => sectionsFor(discipline) as unknown as Section[], [discipline]);

  const routesQ = useQuery({ queryKey: ["routes", gymId], queryFn: () => api.routes(gymId), refetchInterval: 12000 });
  const logQ = useQuery({ queryKey: ["log", user.id], queryFn: () => api.log(user.id) });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: api.tags });
  const gymsQ = useQuery({ queryKey: ["gyms"], queryFn: api.gyms });
  const meQ = useQuery({ queryKey: ["me", user.id], queryFn: () => api.me(user.id) });
  const completed = useMemo(() => new Set((logQ.data || []).map((e) => e.routeId)), [logQ.data]);
  const flashed = useMemo(() => new Set((logQ.data || []).filter((e) => e.flash).map((e) => e.routeId)), [logQ.data]);
  const tagNames = useMemo(() => new Map((tagsQ.data || []).map((t) => [t.id, t.name])), [tagsQ.data]);
  const resets = gymsQ.data?.find((g) => g.id === gymId)?.resets || {};

  // This floor plan's routes after the filters (the Cave's problems are drawn only once the Cave is open).
  const matching = useMemo(() => (routesQ.data || []).filter((r) => mapOf(r) === discipline && routeMatches(filters, discipline, r, completed)), [routesQ.data, discipline, filters, completed]);
  const visible = useMemo(() => matching.filter((r) => {
    const sid = findWallSectionAt(r.mapX, r.mapY, discipline);
    if (sid === CAVE_ID) return zoomed === CAVE_ID;
    return discipline === "rope" || !!sid;
  }), [matching, discipline, zoomed]);

  const selected = useMemo(() => visible.find((r) => r.id === selectedId) || null, [visible, selectedId]);
  const say = (m: string, ms = 1800) => { setToast(m); setTimeout(() => setToast(""), ms); };

  // ---------- view transform (set on the DOM directly) ----------
  const placePreview = useCallback(() => {
    const card = previewRef.current, vp = viewportRef.current, canvas = canvasRef.current;
    const id = selectedRef.current;
    if (!card || !vp || !canvas || !id) return;
    const m = canvas.querySelector<HTMLElement>(`.route-marker[data-route-id="${id}"]`);
    if (!m) return;
    const v = vp.getBoundingClientRect(), r = m.getBoundingClientRect();
    const cw = card.offsetWidth;
    if (!pvOpenRef.current) baseH.current = card.offsetHeight; // the card's height with the Flash/camera row folded away
    const ch = baseH.current || card.offsetHeight;          // placed by that height, so opening the row grows it downward only
    let left = r.left + r.width / 2 - v.left - cw / 2;
    left = clamp(left, 18, Math.max(18, v.width - cw - 18));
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

  // Map -> screen turn by k quarter turns about the canvas centre, and back (used to place a new route).
  const turnPoint = (x: number, y: number, k = view.current.rot): [number, number] => {
    const H = dims.current.H;
    let dx = x - W / 2, dy = y - H / 2;
    for (let i = ((k % 4) + 4) % 4; i > 0; i--) [dx, dy] = [-dy, dx];
    return [W / 2 + dx, H / 2 + dy];
  };
  const clientToMap = (cx: number, cy: number): [number, number] => {
    const rect = viewportRef.current!.getBoundingClientRect(), v = view.current, H = dims.current.H;
    let dx = (cx - rect.left - v.tx) / v.scale - W / 2, dy = (cy - rect.top - v.ty) / v.scale - H / 2;
    for (let i = ((v.rot % 4) + 4) % 4; i > 0; i--) [dx, dy] = [dy, -dx];
    return [((W / 2 + dx) / W) * 100, ((H / 2 + dy) / H) * 100];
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
    setZoomed(null); setSelectedId(null); setPlacing(false);
    fitToScreen();
  }, [discipline, fitToScreen]);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const ro = new ResizeObserver(() => { if (!zoomedRef.current) fitToScreen(); });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [fitToScreen]);
  useLayoutEffect(() => { apply(); }, [apply, selectedId, visible, pvOpen]);
  useEffect(() => { setPvOpen(false); setPvFlash(false); setPvFile(null); }, [selectedId]);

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
    setViewMode("map");
    setTimeout(() => { if (sid) zoomTo(sid); setSelectedId(r.id); }, 50);
  }, [focusId, routesQ.data, discipline, zoomTo]);

  // Back on the map after the list: the canvas was hidden, so re-fit.
  useEffect(() => { if (viewMode === "map") requestAnimationFrame(() => { if (!zoomedRef.current) fitToScreen(); else apply(); }); }, [viewMode, fitToScreen, apply]);

  // ---------- pan / zoom / pinch ----------
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let dragging = false, lastX = 0, lastY = 0;
    // Momentum: the release velocity (px/ms, smoothed) keeps the map gliding, decaying with friction like a heavy sheet.
    let vx = 0, vy = 0, lastT = 0, glide = 0;
    const stopGlide = () => { cancelAnimationFrame(glide); glide = 0; };
    const startGlide = () => {
      stopGlide();
      if (Math.hypot(vx, vy) < 0.15 || performance.now() - lastT > 80) return; // a pause before release means no fling
      let prev = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(now - prev, 32); prev = now;
        view.current.tx += vx * dt; view.current.ty += vy * dt;
        const k = Math.exp(-dt / 325); vx *= k; vy *= k; // time constant: ~1s to rest
        apply();
        if (Math.hypot(vx, vy) > 0.02) glide = requestAnimationFrame(tick); else glide = 0;
      };
      glide = requestAnimationFrame(tick);
    };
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

    const onWheel = (e: WheelEvent) => { e.preventDefault(); stopGlide(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 0.9); };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (movingRef.current && (e.target as HTMLElement).closest(".route-marker")) return; // a press on a route drags the route, not the map
      stopGlide(); vx = vy = 0;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size > 1) { dragging = false; panMoved.current = true; return; }
      dragging = true; panMoved.current = false; lastX = e.clientX; lastY = e.clientY; lastT = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!dragging || pointers.size > 1) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        if (!panMoved.current) { try { vp.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } } // capturing earlier would swallow taps on markers
        panMoved.current = true;
      }
      const now = performance.now(), dtv = Math.max(now - lastT, 1);
      if (lastT) { vx = 0.8 * (dx / dtv) + 0.2 * vx; vy = 0.8 * (dy / dtv) + 0.2 * vy; } // light smoothing
      lastT = now;
      view.current.tx += dx; view.current.ty += dy; lastX = e.clientX; lastY = e.clientY;
      apply();
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 1) { const [p] = [...pointers.values()]; lastX = p.x; lastY = p.y; dragging = true; } else dragging = false;
      if (!pointers.size) { if (panMoved.current) startGlide(); setTimeout(() => { panMoved.current = false; }, 0); }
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
      stopGlide();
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
  const setFilters = (f: Filters) => setFiltersBy((all) => ({ ...all, [discipline]: f }));
  const zoomBy = (factor: number) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    animate(() => (viewportRef.current as any)._zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor));
  };
  const rotate = () => {
    view.current.rot++;
    setRot(view.current.rot);
    if (zoomed) zoomTo(zoomed); else animate(fitToScreen);
  };
  // A tap on a route outside the area you are viewing goes to that route's area first; a tap inside it opens the route (as on the old site).
  const tapMarker = (r: Route) => {
    const sid = findWallSectionAt(r.mapX, r.mapY, discipline) as string | null;
    if (sid && sid !== zoomed) { setSelectedId(null); zoomTo(sid); return; }
    select(r);
  };
  const select = (r: Route) => { setNewId(null); setSelectedId(r.id); };
  const refresh = () => { qc.invalidateQueries({ queryKey: ["routes", gymId] }); qc.invalidateQueries({ queryKey: ["log", user.id] }); qc.invalidateQueries({ queryKey: ["me", user.id] }); };
  const isProj = (id: string) => !!meQ.data?.projectIds?.includes(id);
  const logSend = async (r: Route, flash: boolean) => {
    try {
      await api.logSend(r.id, flash, isProj(r.id)); // a project is finished by sending it
      say(flash ? "Flash logged" : "Send logged");
      refresh();
      playCounter(user.id);
    } catch (err) { say((err as Error).message, 2500); }
  };

  // The preview card's second tap: log it, then upload any attached photo/video against the new log entry.
  async function confirmSend() {
    if (!selected || pvBusy) return;
    setPvBusy(true);
    try {
      const { entry } = await api.logSend(selected.id, pvFlash, isProj(selected.id));
      say(pvFlash ? "Flash logged" : "Send logged");
      refresh();
      playCounter(user.id);
      if (pvFile) api.uploadMedia(selected.id, pvFile, { logEntryId: entry.id }).then(() => { say("Media added"); qc.invalidateQueries({ queryKey: ["media"] }); }).catch((e) => say((e as Error).message, 3000));
      setPvOpen(false); setPvFlash(false); setPvFile(null);
    } catch (err) { say((err as Error).message, 2500); }
    finally { setPvBusy(false); }
  }

  // Random Climb: flashes through random markers, slowing down as it lands, then opens the winner's card.
  async function randomClimb() {
    if (randomRunning) return;
    const pool = matching.filter((r) => findWallSectionAt(r.mapX, r.mapY, discipline) !== CAVE_ID);
    if (!pool.length) { say("No routes to pick from"); return; }
    setRandomRunning(true); setPlacing(false); setSelectedId(null); setViewMode("map");
    if (zoomed) { setZoomed(null); animate(fitToScreen); }
    const winner = pool[Math.floor(Math.random() * pool.length)];
    let cur: Route | null = null;
    const STEPS = 20;
    for (let i = 0; i < STEPS; i++) {
      let next = i === STEPS - 1 ? winner : pool[Math.floor(Math.random() * pool.length)];
      if (next === cur && pool.length > 1) next = pool[(pool.indexOf(next) + 1) % pool.length]; // always visibly change
      cur = next;
      setLitId(next.id);
      await sleep(40 + i * i * 0.35); // ~40ms at first, easing out to ~170ms
    }
    await sleep(600);
    setLitId(null); setRandomRunning(false);
    const sid = findWallSectionAt(winner.mapX, winner.mapY, discipline);
    setSelectedId(winner.id);
    if (sid) zoomTo(sid);
  }

  // Admin MOVE: press (long-press on touch) and drag a route; on release it is saved at the new spot, in whatever wall it landed.
  const drag = useRef<{ id: string; sx: number; sy: number; l: number; t: number; armed: boolean; moved: boolean; timer: number } | null>(null);
  const dragDown = (e: React.PointerEvent<HTMLDivElement>, r: Route) => {
    if (!movingRef.current) return;
    const el = e.currentTarget;
    clearTimeout(drag.current?.timer);
    drag.current = { id: r.id, sx: e.clientX, sy: e.clientY, l: parseFloat(el.style.left), t: parseFloat(el.style.top), armed: false, moved: false, timer: 0 };
    try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const arm = () => { if (drag.current) { drag.current.armed = true; el.classList.add("selected"); } };
    if (e.pointerType === "mouse") arm(); else drag.current.timer = window.setTimeout(arm, 500);
  };
  const dragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.armed) { if (Math.abs(e.clientX - d.sx) > 8 || Math.abs(e.clientY - d.sy) > 8) clearTimeout(d.timer); return; }
    const [nx, ny] = clientToMap(e.clientX, e.clientY), [fx, fy] = clientToMap(d.sx, d.sy);
    if (Math.abs(nx - fx) > 0.3 || Math.abs(ny - fy) > 0.3) d.moved = true;
    e.currentTarget.style.left = `${clamp(d.l + nx - fx, 0, 100)}%`;
    e.currentTarget.style.top = `${clamp(d.t + ny - fy, 0, 100)}%`;
  };
  const dragUp = async (e: React.PointerEvent<HTMLDivElement>, r: Route) => {
    const d = drag.current, el = e.currentTarget;
    drag.current = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (!d.armed) return;
    el.classList.remove("selected");
    if (!d.moved) return;
    const mx = clamp(parseFloat(el.style.left), 0, 100), my = clamp(parseFloat(el.style.top), 0, 100);
    const sid = findWallSectionAt(mx, my, discipline) as string | null;
    const snapBack = () => { el.style.left = `${r.mapX}%`; el.style.top = `${r.mapY}%`; };
    if (discipline === "rope" && (sid === CAVE_ID) !== (disciplineOf(r) === "boulder")) {
      say(disciplineOf(r) === "boulder" ? "Cave problems stay in the Cave" : "Rope routes can't go in the Cave", 2200); snapBack(); return;
    }
    try { await api.updateRoute(r.id, { mapX: mx, mapY: my, ...(sid ? { wallSection: sid } : {}) }); say("Route moved"); refresh(); }
    catch { say("Couldn't move that route", 2200); snapBack(); }
  };
  const toggleMove = () => { setMoving((m) => !m); setPlacing(false); setSelectedId(null); };
  useEffect(() => { if (viewMode === "list" || placing) setMoving(false); }, [viewMode, placing]);

  // Add Route: tap the wall where the route starts, then fill in the form.
  function place(e: React.MouseEvent) {
    const [mx, my] = clientToMap(e.clientX, e.clientY).map((n) => clamp(n, 0, 100)) as [number, number];
    const sid = findWallSectionAt(mx, my, discipline) as string | null;
    if (!sid) { say(sections.length === 1 ? "Tap on a wall to place a route" : "Tap inside a wall section to place a route", 2200); return; }
    const sec = sections.find((s) => s.id === sid);
    setPlacement({ mapX: mx, mapY: my, wallSection: sid, discipline: sec?.boulder ? "boulder" : discipline, areaName: sec?.name || "the gym floor plan" }); // the Cave is bouldering
  }

  const k = ((rot % 4) + 4) % 4;
  const H = heightFor(discipline);
  const dim = (id: string | null) => (zoomed && id !== zoomed ? "dimmed" : "");
  const filtered = filtersActive(filters, discipline);
  const switchView = (v: "map" | "list") => { setViewMode(v); setPlacing(false); setSelectedId(null); setLayersOpen(false); };
  const hint = moving ? "Press and drag a route to reposition it — long-press on mobile"
    : placing ? "Tap the wall where the route starts to place it"
    : heat ? (heat === "completed" ? "Color shows total completions · pale = fewest, dark = most" : "Color shows difficulty · pale = easiest, dark = hardest") : "";

  return (
    <div className="map-page">
      <div className="map-topbar">
        <div className="discipline-bar">
          <DisciplineToggle value={discipline} onChange={setDiscipline} />
          <span className="count">{routesQ.isLoading ? "Loading…" : routesQ.isError ? "Couldn't load routes" : `${matching.length} routes`}</span>
        </div>
        <button type="button" className={`tool map-menu-btn ${layersOpen || filtered || heat ? "active" : ""}`} aria-expanded={layersOpen} aria-haspopup="true" aria-label="More options" title="More options" onClick={() => setLayersOpen(!layersOpen)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          {unreadNews(user.id) > 0 && <span className="badge-dot">{unreadNews(user.id)}</span>}
        </button>
        <AnimatePresence>{layersOpen && (
          <motion.div key="menu" className="map-menu" ref={menuRef} role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.18, ease: EASE_OUT } }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.12, ease: EASE_OUT } }}>
            <div className="seg view-seg" role="group" aria-label="View">
              <button type="button" className={viewMode === "list" ? "active" : ""} aria-pressed={viewMode === "list"} onClick={() => switchView("list")}><Px name="list" size={16} /><span>List</span></button>
              <button type="button" className={viewMode === "map" ? "active" : ""} aria-pressed={viewMode === "map"} onClick={() => switchView("map")}><Px name="mapPin" size={16} /><span>Map</span></button>
            </div>
            <div className="menu-heat">
              <button type="button" className={`tool ${filtered ? "active" : ""}`} aria-pressed={filtered} aria-label="Filters" title="Filters" onClick={() => { setLayersOpen(false); setFilterOpen(true); }}><Px name="filter" /></button>
              <button type="button" className={`tool ${heat === "completed" ? "active" : ""}`} aria-pressed={heat === "completed"} aria-label="Completed-climbs heatmap" title="Completed climbs" onClick={() => setHeat(heat === "completed" ? null : "completed")}><Px name="check" /></button>
              <button type="button" className={`tool ${heat === "difficulty" ? "active" : ""}`} aria-pressed={heat === "difficulty"} aria-label="Difficulty heatmap" title="Difficulty" onClick={() => setHeat(heat === "difficulty" ? null : "difficulty")}><Px name="thermo" /></button>
            </div>
            <button type="button" className="menu-btn" disabled={randomRunning || viewMode === "list"} onClick={() => { setLayersOpen(false); randomClimb(); }}><Px name="dice" size={18} /><span>Random Climb</span></button>
            <button type="button" className="menu-btn" onClick={() => navigate("/gym-stats")}><Px name="layer" size={18} /><span>Gym Stats</span></button>
            <button type="button" className="menu-btn" onClick={() => { setLayersOpen(false); setNewsOpen(true); }}><Px name="news" size={18} /><span>News</span>{unreadNews(user.id) > 0 && <span className="badge-dot">{unreadNews(user.id)}</span>}</button>
          </motion.div>
        )}</AnimatePresence>
      </div>

      <div
        className={`map-viewport ${viewMode === "list" ? "hidden" : ""} ${placing ? "placing" : ""}`}
        ref={viewportRef}
        onClick={(e) => {
          if (panMoved.current) return;
          const t = e.target as HTMLElement;
          if (placing) { if (!t.closest(".route-marker, button")) place(e); return; }
          if (t.closest(".wall-zone, .route-marker, .route-preview, button")) return;
          setSelectedId(null);
          backToFull();
        }}
      >
        <div ref={canvasRef} className={`map-canvas ${discipline === "rope" ? "rope-map" : ""} ${randomRunning ? "randomizing" : ""}`} style={{ width: W, height: H }}>
          <svg className="floor-plan" viewBox="0 0 100 100" preserveAspectRatio="none">
            {sections.map((s) => (sectionPolygons(s) as number[][][]).map((poly, i) => (
              <polygon
                key={`${s.id}-${i}`}
                className={`wall-zone ${s.boulder ? "cave" : ""} ${dim(s.id)}`}
                points={toPoints(poly)}
                onClick={() => { if (panMoved.current || placing) return; setSelectedId(null); if (zoomed !== s.id) zoomTo(s.id); }}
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
            const fresh = resets[s.id] && Date.now() - new Date(resets[s.id]).getTime() < 7 * 864e5; // reset in the last 7 days
            const text = s.labelAt && s.labelWrap ? s.name.split(" ").flatMap((w, i, a) => (i < a.length - 1 ? [w, <br key={i} />] : [w])) : s.name;
            return (
              <div
                key={s.id}
                className={`wall-label ${s.labelSmall ? "sm" : ""} ${s.boulder ? "cave" : ""} ${dim(s.id)}`}
                style={{ left: `${left}%`, top: `${top}%`, textAlign: s.labelAt ? (s.labelAlign === "left" ? "right" : ((s.labelAlign as any) || "center")) : "center", ["--dx" as any]: dx, ["--dy" as any]: dy }}
              >{fresh && <span className="new-set">New Set</span>}{text}</div>
            );
          })}

          {visible.map((r) => {
            const look = markerLook(r, heat);
            const rope = disciplineOf(r) === "rope";
            const done = completed.has(r.id);
            return (
              <div
                key={r.id}
                className={`route-marker ${moving ? "movable" : ""} ${rope ? "rope" : ""} ${done ? "completed" : ""} ${r.id === selectedId ? "selected" : ""} ${r.id === litId ? "lit" : ""} ${r.id === newId ? "new" : ""} ${dim(findWallSectionAt(r.mapX, r.mapY, discipline))}`}
                style={{ left: `${r.mapX}%`, top: `${r.mapY}%`, background: look.bg, color: look.color }}
                data-route-id={r.id}
                data-hold={look.hold}
                role="button"
                tabIndex={0}
                aria-label={`${routeLabel(r)}, ${r.holdType}, ${done ? "completed" : "not yet completed"}`}
                onClick={() => { if (!panMoved.current && !placing && !moving && !randomRunning) tapMarker(r); }}
                onKeyDown={(e) => { if (e.key === "Enter" && !placing && !moving && !randomRunning) tapMarker(r); }}
                onPointerDown={(e) => dragDown(e, r)} onPointerMove={dragMove} onPointerUp={(e) => dragUp(e, r)} onPointerCancel={(e) => { clearTimeout(drag.current?.timer); drag.current = null; e.currentTarget.classList.remove("selected"); }}
                onContextMenu={(e) => { if (moving) e.preventDefault(); }}
              >
                <span className="marker-grade">{look.label}</span>
              </div>
            );
          })}
        </div>

        <div className="zoom-controls">
          <button type="button" aria-label="Rotate map 90 degrees" onClick={rotate}><Px name="rotate" size={24} /></button>
          <button type="button" aria-label="Reset view" onClick={() => { setSelectedId(null); backToFull(); }}><Px name="expand" size={24} /></button>
          <button type="button" aria-label="Zoom out" onClick={() => zoomBy(0.8)}><Px name="zoomOut" size={24} /></button>
          <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><Px name="zoomIn" size={24} /></button>
        </div>

        <button type="button" className={`add-route-btn ${placing ? "cancel" : ""}`} aria-label={placing ? "Cancel adding a route" : "Add route"} title="Add route" onClick={() => { setPlacing(!placing); setSelectedId(null); }}>{placing ? "Cancel" : <Px name="addRoute" size={32} />}</button>
        {admin && !placing && viewMode === "map" && (
          <div className="admin-map-tools">
            <button type="button" className={`move-btn ${moving ? "on" : ""}`} aria-pressed={moving} aria-label={moving ? "Cancel moving routes" : "Move routes"} title={moving ? "Cancel" : "Move routes"} onClick={toggleMove}><Px name="move" size={30} /></button>
            <AnimatePresence>{zoomed && (
              <motion.button key="reset" type="button" className="reset-btn" onClick={() => setResetting(true)}
                initial={{ opacity: 0, scale: 0.8, x: -8 }} animate={{ opacity: 1, scale: 1, x: 0 }} exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.14 } }}>RESET</motion.button>
            )}</AnimatePresence>
          </div>
        )}
        {hint && <div className="map-hint">{hint}</div>}

        <AnimatePresence>
        {selected && !placing && (
          <motion.div key="preview" className={`route-preview ${meQ.data?.projectIds?.includes(selected.id) ? "project" : ""}`} ref={previewRef}
            exit={{ opacity: 0, filter: "blur(2px)", transition: { duration: 0.12, ease: EASE_OUT } }}>
            <button type="button" className="preview-close" aria-label="Close preview" onClick={() => setSelectedId(null)}><Xmark width={14} height={14} /></button>
            <button type="button" className="grade-badge" style={{ background: HOLD_COLOR_HEX[selected.holdColor as keyof typeof HOLD_COLOR_HEX], color: HOLD_COLOR_TEXT[selected.holdColor as keyof typeof HOLD_COLOR_TEXT] }} aria-label="Open route details" onClick={() => setDrawerId(selected.id)}>
              <strong>{gradeLabel(selected)}</strong>
              <small>{selected.holdType}</small>
            </button>
            {(() => {
              const sent = completed.has(selected.id) && !pvOpen && !pvBusy; // already sent: greyed SENT!, a tap just shakes
              return (
                <button type="button" className={`preview-send ${sent ? "sent" : ""} ${deny ? "deny" : ""}`} aria-disabled={sent || undefined} disabled={pvBusy}
                  onAnimationEnd={(e) => { if (e.target === e.currentTarget) setDeny(false); }} onClick={() => (sent ? setDeny(true) : pvOpen ? confirmSend() : setPvOpen(true))}>
                  <span key={pvBusy ? "busy" : sent ? "sent" : pvOpen ? "send" : "log"} className="swap-text">{pvBusy ? "Logging…" : sent ? "SENT!" : pvOpen ? "Send it" : "Log Send"}</span>
                </button>
              );
            })()}
            <AnimatePresence initial={false}>{pvOpen && (
              <motion.div key="extra" className="preview-extra-wrap" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1, transition: { duration: 0.22, ease: EASE_OUT } }} exit={{ height: 0, opacity: 0, transition: { duration: 0.16, ease: EASE_OUT } }}>
              <div className="preview-extra">
                <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => { setPvFile(e.target.files?.[0] || null); e.target.value = ""; }} />
                <button type="button" className={`mini-btn ${pvFile ? "on" : ""}`} aria-label={pvFile ? `Attached: ${pvFile.name}` : "Add a photo or video"} title={pvFile ? pvFile.name : "Add a photo or video"} onClick={() => fileRef.current?.click()}><Camera width={22} height={22} /></button>
                <button type="button" className={`mini-btn ${pvFlash ? "on" : ""}`} aria-pressed={pvFlash} aria-label="Flash" title="Flash" onClick={() => setPvFlash(!pvFlash)}><Px name="flash" /></button>
              </div>
              </motion.div>
            )}</AnimatePresence>
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {viewMode === "list" && (
        <div className="route-list-view">
          <RouteList
            key={discipline}
            sections={sections} routes={matching} discipline={discipline} heat={heat}
            resets={resets} completed={completed} flashed={flashed} tagNames={tagNames}
            onOpen={setDrawerId} onChanged={refresh} onLog={logSend} onError={(m) => say(m, 2500)}
          />
        </div>
      )}

      <AnimatePresence>{toast && <motion.div key="toast" className="toast" role="status" exit={{ opacity: 0, y: 12, transition: { duration: 0.17, ease: EASE_OUT } }}>{toast}</motion.div>}</AnimatePresence>

      <ResetWallModal open={resetting} onClose={() => setResetting(false)} wallName={(sections.find((s) => s.id === zoomed) as { name?: string } | undefined)?.name || "this wall"}
        onReset={async (key) => { const res = await api.resetWall(gymId, zoomed!, key); say(`Removed ${res.removed} route${res.removed === 1 ? "" : "s"}`, 2400); setSelectedId(null); refresh(); qc.invalidateQueries({ queryKey: ["gyms"] }); }} />
      <NewsSheet userId={user.id} isOpen={newsOpen} onClose={() => setNewsOpen(false)} onChange={() => setNewsTick((n) => n + 1)} />
      <FilterSheet isOpen={filterOpen} onClose={() => setFilterOpen(false)} discipline={discipline} filters={filters} onChange={setFilters} tags={tagsQ.data || []} />
      <AddRouteSheet
        placement={placement} gymId={gymId} tags={tagsQ.data || []}
        onClose={() => { setPlacement(null); setPlacing(false); }}
        onCreated={(r) => { setPlacement(null); setPlacing(false); setNewId(r.id); say("Route added to the gym"); refresh(); qc.invalidateQueries({ queryKey: ["tags"] }); }}
      />
      <RouteDetail routeId={drawerId} onClose={() => setDrawerId(null)} onChanged={refresh} />
    </div>
  );
}
