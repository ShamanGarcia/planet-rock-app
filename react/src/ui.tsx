import type { CSSProperties, ReactNode } from "react";
import { HOLD_COLORS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, gradeScaleLabel } from "@legacy/data/constants.js";
import type { Discipline } from "./filters";

// Small shared controls, styled in app.css (the same chip/segment look as the legacy app).

export function DisciplineToggle({ value, onChange }: { value: Discipline; onChange: (d: Discipline) => void }) {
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
