import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ROPE_BASE_GRADES, decodeRopeGrade, gradeScaleLabel, ropeGradeIndex } from "@legacy/data/constants.js";
import type { Discipline } from "./filters";

// Form controls shared across the app, all drawn as the grade popover on the old site: a button that opens a
// small panel of big buttons. Dropdown = any list of options; GradePick = a grade (boulder grid, or rope -/+ and 5.7-5.14);
// ColorPicker = hex field + swatches for the accent color.

const EASE = [0.32, 0.72, 0, 1] as const;
const POP = {
  initial: { opacity: 0, y: -4, scale: 0.95 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: EASE } },
  exit: { opacity: 0, y: -4, scale: 0.95, transition: { duration: 0.12, ease: EASE } },
};

// Open/close state for a popover anchored to a button. The panel is portalled to <body> and positioned from the button
// (so no card, sheet or swipe row can clip it); it opens upward when there is more room above. Closes on an outside
// press, Escape or page scroll. `onClose` runs for every way of closing (grades commit their choice there).
function usePopover(onClose?: () => void) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const [host, setHost] = useState<HTMLElement>(document.body);
  const box = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const openRef = useRef(false);
  openRef.current = open;
  const close = useCallback(() => { if (!openRef.current) return; setOpen(false); closeRef.current?.(); }, []);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => box.current?.contains(t as Node) || pop.current?.contains(t as Node);
    const away = (e: PointerEvent) => { if (!inside(e.target)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const scroll = (e: Event) => { if (!inside(e.target)) close(); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", close);
    };
  }, [open, close]);
  const toggle = () => {
    if (openRef.current) { close(); return; }
    const r = box.current!.getBoundingClientRect();
    // Inside a modal sheet (a top-layer <dialog>) the panel must live in that dialog to be seen and clicked. A transformed
    // ancestor would re-base `position: fixed`, so the host's real origin is measured with a zero-size probe.
    const host = (box.current!.closest("dialog") as HTMLElement | null) || document.body;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden";
    host.appendChild(probe);
    const o = probe.getBoundingClientRect();
    host.removeChild(probe);
    const W = Math.min(236, window.innerWidth - 16);
    const left = Math.min(Math.max(r.left, 8), window.innerWidth - W - 8);
    const below = window.innerHeight - r.bottom - 14, above = r.top - 14;
    const up = below < 300 && above > below;
    setHost(host);
    setPos(up ? { left: left - o.left, width: W, top: r.top - 6 - o.top, translate: "0 -100%", maxHeight: Math.min(380, above), transformOrigin: "bottom left" }
              : { left: left - o.left, width: W, top: r.bottom + 6 - o.top, maxHeight: Math.min(380, below), transformOrigin: "top left" });
    setOpen(true);
  };
  const panel = (node: ReactNode) => createPortal(<AnimatePresence>{open && node}</AnimatePresence>, host);
  return { open, pos, box, pop, toggle, close, panel };
}

// ---------- Dropdown ----------
export interface Option { value: string; label: string; swatch?: { bg: string; fg: string } } // swatch: draw this choice in its own colors

export function Dropdown({ title, value, options, onChange, none, placeholder, className }: {
  title: string; value: string; options: Option[]; onChange: (v: string) => void;
  none?: string; placeholder?: string; className?: string; // `none`: label of a full-width row that clears the choice
}) {
  const { open, pos, box, pop, toggle, close, panel } = usePopover();
  const current = options.find((o) => o.value === value);
  const pick = (v: string) => { onChange(v); close(); };
  return (
    <div className={`grade-pick ${className || ""}`} ref={box}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={title} onClick={toggle} style={current?.swatch && { background: current.swatch.bg, color: current.swatch.fg }}>
        {current ? current.label : value === "" ? (placeholder ?? none ?? title) : title}
      </button>
      {panel(
          <motion.div key="pop" ref={pop} className="grade-pop" style={pos} role="dialog" aria-label={title} {...POP}>
            <h4>{title}</h4>
            <div className="cols">
              {none !== undefined && <button type="button" className={`wide ${value === "" && !placeholder ? "sel" : ""}`} style={{ ["--n" as string]: 0 }} onClick={() => pick("")}>{none}</button>}
              {options.map((o, i) => (
                <button key={o.value} type="button" className={`${value === o.value ? "sel" : ""} ${options.length > 1 && i === options.length - 1 && options.length % 2 === 1 ? "wide" : ""}`}
                  style={{ ["--n" as string]: Math.min(i + 1, 10), ...(o.swatch && { background: o.swatch.bg, color: o.swatch.fg }) }} onClick={() => pick(o.value)}>{o.label}</button>
              ))}
            </div>
          </motion.div>
      )}
    </div>
  );
}

// ---------- GradePick ----------
// Like the old site: the panel stays open while you tap (so "5.12" then "+" works) and the choice is saved when it closes.
// `display` replaces the button text (e.g. to show a community estimate while the panel edits your own).
export function GradePick({ discipline, value, onChange, none, placeholder, title, display }: {
  discipline: Discipline; value: number | null | undefined; onChange: (g: number | null) => void;
  none?: string; placeholder?: string; title: string; display?: string;
}) {
  const rope = discipline === "rope";
  const [sel, setSel] = useState<number | null | undefined>(value);
  const selRef = useRef(sel); selRef.current = sel;
  const valueRef = useRef(value); valueRef.current = value;
  const { open, pos, box, pop, toggle, close, panel } = usePopover(() => {
    const s = selRef.current;
    if (s === undefined || s === valueRef.current) return; // nothing changed
    if (s === null && none === undefined) return; // "no grade" isn't offered here
    onChange(s);
  });
  const show = () => { setSel(value); toggle(); };
  const max = rope ? 23 : 12;
  const decoded = rope && sel != null ? (decodeRopeGrade(sel) as { base: number; modifier: string }) : null;
  const setMod = (m: string) => { if (decoded) setSel(ropeGradeIndex(decoded.base, decoded.modifier === m ? "" : m)); };
  const setBase = (b: number) => setSel(ropeGradeIndex(b, decoded?.modifier ?? ""));
  return (
    <div className="grade-pick" ref={box}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={title} onClick={open ? close : show}>
        {display ?? (value == null ? (none ?? placeholder ?? "Select") : gradeScaleLabel(value, discipline))}
      </button>
      {panel(
          <motion.div key="pop" ref={pop} className={`grade-pop ${rope ? "rope" : ""}`} style={pos} role="dialog" aria-label={title} {...POP}>
            <h4>{title}</h4>
            {none !== undefined && <button type="button" className={`wide ungraded ${sel == null ? "sel" : ""}`} style={{ ["--n" as string]: 0 }} onClick={() => setSel(null)}>{none}</button>}
            {rope ? (
              <>
                <div className="rgp-mods">
                  {["-", "+"].map((m, i) => (
                    <button key={m} type="button" className={decoded?.modifier === m ? "sel" : ""} aria-pressed={decoded?.modifier === m} aria-label={m === "-" ? "Minus" : "Plus"}
                      style={{ ["--n" as string]: i + 1 }} disabled={!decoded} onClick={() => setMod(m)}>{m === "-" ? "−" : "+"}</button>
                  ))}
                </div>
                <div className="rgp-grid">
                  {ROPE_BASE_GRADES.map((b: number, i: number) => (
                    <button key={b} type="button" className={decoded?.base === b ? "sel" : ""} aria-pressed={decoded?.base === b} style={{ ["--n" as string]: i + 3 }} onClick={() => setBase(b)}>5.{b}</button>
                  ))}
                </div>
              </>
            ) : (
              <div className="cols">
                {Array.from({ length: max + 1 }, (_, g) => (
                  <button key={g} type="button" className={`${sel === g ? "sel" : ""} ${g === max && (max + 1) % 2 === 1 ? "wide" : ""}`} style={{ ["--n" as string]: Math.min(g + 1, 10) }} onClick={() => setSel(g)}>{gradeScaleLabel(g, discipline)}</button>
                ))}
              </div>
            )}
          </motion.div>
      )}
    </div>
  );
}

// ---------- ColorPicker ----------
export const ACCENT_SWATCHES = [
  { name: "Red", hex: "#bf2c37" }, { name: "Rose", hex: "#e31b54" }, { name: "Pink", hex: "#dd2590" }, { name: "Purple", hex: "#7f56d9" },
  { name: "Violet", hex: "#6938ef" }, { name: "Blue", hex: "#1570ef" }, { name: "Cyan", hex: "#0086c9" }, { name: "Teal", hex: "#0e9384" },
  { name: "Green", hex: "#079455" }, { name: "Amber", hex: "#dc6803" }, { name: "Orange", hex: "#ec4a0a" }, { name: "Gray", hex: "#475467" },
];
const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
function normalizeHex(text: string) {
  const m = HEX_RE.exec(text.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return "#" + (h.length === 3 ? [...h].map((c) => c + c).join("") : h);
}
function hsvToHex(h: number, s: number, v: number) {
  const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${f(5)}${f(3)}${f(1)}`;
}
function hexToHsv(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

// A hex field with a color chip that opens a saturation/brightness square, a hue slider and swatches (the old site's picker).
export function ColorPicker({ color, onChange }: { color: string; onChange: (hex: string) => void }) {
  const [hex, setHex] = useState(color);
  const [text, setText] = useState(color.toUpperCase());
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const [open, setOpen] = useState(false);
  const [bad, setBad] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const sv = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  // Stays open while you scroll or tap around the form; only a press outside the picker (or the x / Escape) closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const apply = (next: string, nextHsv = hexToHsv(next), keepText = false) => {
    setHex(next); setHsv(nextHsv); setBad(false);
    if (!keepText) setText(next.toUpperCase());
    onChange(next);
  };
  const fromSquare = (e: React.PointerEvent) => {
    const r = sv.current!.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const s = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1), v = 1 - Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1);
    apply(hsvToHex(hsv.h, s, v), { h: hsv.h, s, v });
  };
  return (
    <div className="cp" ref={root} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <div className="cp-field" onClick={() => setOpen(true)}>
        <input type="text" className={`cp-hex ${bad ? "invalid" : ""}`} value={text} spellCheck={false} autoComplete="off" aria-label="Accent color (hex)"
          onFocus={() => setOpen(true)}
          onChange={(e) => { setText(e.target.value); const n = normalizeHex(e.target.value); if (n) apply(n, undefined, true); else setBad(true); }}
          onBlur={() => { if (!bad) setText(hex.toUpperCase()); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setOpen(false); } }} />
        <span className="cp-chip" aria-hidden="true" style={{ background: hex }} />
      </div>
      {bad && <div className="cp-error">Provide a valid color value</div>}
      <AnimatePresence>
        {open && (
          <motion.div key="cp" className="cp-pop" {...POP}>
            <button type="button" className="cp-close" aria-label="Close color picker" onClick={() => setOpen(false)}>&times;</button>
            <div className="cp-sv" ref={sv} role="slider" aria-label="Saturation and brightness" aria-valuenow={Math.round(hsv.s * 100)} style={{ ["--hue" as string]: `hsl(${hsv.h} 100% 50%)` }}
              onPointerDown={(e) => { dragging.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); fromSquare(e); }}
              onPointerMove={(e) => { if (dragging.current) fromSquare(e); }}
              onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }}>
              <div className="cp-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
            </div>
            <input type="range" className="hue-slider" min={0} max={359} value={Math.round(hsv.h) % 360} aria-label="Hue"
              onChange={(e) => { const h = Number(e.target.value); apply(hsvToHex(h, hsv.s, hsv.v), { h, s: hsv.s, v: hsv.v }); }} />
            <div className="swatch-picker">
              {ACCENT_SWATCHES.map((c) => (
                <button key={c.hex} type="button" className={`swatch ${hex === c.hex ? "selected" : ""}`} style={{ ["--swatch" as string]: c.hex }} aria-label={c.name} title={c.name} onClick={() => apply(c.hex)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
