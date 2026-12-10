import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { HOLD_COLORS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT } from "@legacy/data/constants.js";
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
    <div className={`seg disc ${centered ? "centered" : ""} ${open ? "open" : ""}`} data-value={value} role="group" aria-label="Climbing type">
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

const initials = (name: string) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

// Round profile picture (or initials), ringed in the climber's accent color.
export function Avatar({ user, size = 40 }: { user: { name: string; profilePicture?: string | null; accentColor?: string }; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, ["--ring" as string]: user.accentColor || "var(--color-border)" }}>
      {user.profilePicture ? <img src={user.profilePicture} alt="" /> : initials(user.name)}
    </span>
  );
}

export { Dropdown, GradePick, ColorPicker } from "./Controls";
