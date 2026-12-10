import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { HOLD_COLORS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, gradeScaleLabel } from "@legacy/data/constants.js";
import type { Discipline } from "./filters";

// Small shared controls, styled in app.css (the same chip/segment look as the legacy app).

import rockIcon from "./icons/rock.svg";
import rockStackIcon from "./icons/rock-stack.png";

const DISC_ICON: Record<Discipline, string> = { boulder: rockIcon, rope: rockStackIcon };

// Bouldering | Rope switch. Each button hides its 8-bit icon in a drawer; a click unfolds both for a moment, then folds them back (same as the old site).
export function DisciplineToggle({ value, onChange, centered }: { value: Discipline; onChange: (d: Discipline) => void; centered?: boolean }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const pick = (d: Discipline) => {
    onChange(d);
    setOpen(true); clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 1100);
  };
  return (
    <div className={`seg disc ${centered ? "centered" : ""} ${open ? "open" : ""}`} role="group" aria-label="Climbing type">
      {(["boulder", "rope"] as Discipline[]).map((d) => (
        <button key={d} type="button" className={d === value ? "active" : ""} aria-pressed={d === value} onClick={() => pick(d)}>
          <span>{d === "boulder" ? "BOULDERING" : "ROPE"}</span>
          <span className="dt-icon"><img src={DISC_ICON[d]} alt="" width={40} height={40} /></span>
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, onClick, children, style }: { active?: boolean; onClick?: () => void; children: ReactNode; style?: CSSProperties }) {
  return <button type="button" className={`chip ${active ? "active" : ""}`} aria-pressed={!!active} onClick={onClick} style={style}>{children}</button>;
}

export function ColorChips({ value, onPick }: { value: string | null; onPick: (c: string) => void }) {
  return (
    <div className="chip-row">
      {HOLD_COLORS.map((c: string) => (
        <Chip key={c} active={value === c} onClick={() => onPick(c)} style={{ background: (HOLD_COLOR_HEX as any)[c], color: (HOLD_COLOR_TEXT as any)[c] }}>{c}</Chip>
      ))}
    </div>
  );
}

// A <select> over every grade of one scale, with an optional "none" row.
export function GradeSelect({ discipline, value, onChange, none, label }: { discipline: Discipline; value: number | null | undefined; onChange: (g: number | null) => void; none?: string; label: string }) {
  const max = discipline === "rope" ? 23 : 12;
  return (
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      {none !== undefined && <option value="">{none}</option>}
      {Array.from({ length: max + 1 }, (_, g) => <option key={g} value={g}>{gradeScaleLabel(g, discipline)}</option>)}
    </select>
  );
}

const initials = (name: string) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

// Round profile picture (or initials), ringed in the climber's accent color.
export function Avatar({ user, size = 40 }: { user: { name: string; profilePicture?: string | null; accentColor?: string }; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, ["--ring" as string]: user.accentColor || "var(--color-border)" }}>
      {user.profilePicture ? <img src={user.profilePicture} alt="" /> : initials(user.name)}
    </span>
  );
}

// A button showing the current grade; tapping opens a two-column grade grid (like the legacy popover). `none` adds a
// full-width "no grade" row on top (e.g. "Ungraded"); without it the button shows `placeholder` until a grade is picked.
export function GradePick({ discipline, value, onChange, none, placeholder, title }: { discipline: Discipline; value: number | null | undefined; onChange: (g: number | null) => void; none?: string; placeholder?: string; title: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const max = discipline === "rope" ? 23 : 12;
  const pick = (g: number | null) => { setOpen(false); onChange(g); };
  return (
    <div className="grade-pick" ref={box}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={title} onClick={() => setOpen(!open)}>
        {value == null ? (none ?? placeholder ?? "Select") : gradeScaleLabel(value, discipline)}
      </button>
      <AnimatePresence>
      {open && (
        <motion.div key="pop" className="grade-pop" role="dialog" aria-label={title}
          initial={{ opacity: 0, y: -4, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: [0.32, 0.72, 0, 1] } }}
          exit={{ opacity: 0, y: -4, scale: 0.95, transition: { duration: 0.12, ease: [0.32, 0.72, 0, 1] } }}>
          <h4>{title}</h4>
          <div className="cols">
            {none !== undefined && <button type="button" className={`wide ${value == null ? "sel" : ""}`} onClick={() => pick(null)}>{none}</button>}
            {Array.from({ length: max + 1 }, (_, g) => (
              <button key={g} type="button" className={`${value === g ? "sel" : ""} ${g === max && (max + 1) % 2 === 1 ? "wide" : ""}`} onClick={() => pick(g)}>{gradeScaleLabel(g, discipline)}</button>
            ))}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
