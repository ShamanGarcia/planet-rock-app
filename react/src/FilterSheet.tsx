import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { CLIMB_TYPES, HOLD_COLORS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, HOLD_TYPES, gradeScaleLabel, maxGradeFor } from "@legacy/data/constants.js";
import type { Tag } from "./api";
import { defaultFilters, type Discipline, type Filters } from "./filters";
import { Chip } from "./ui";

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

// A from/to pair of selects over one grade scale (the legacy two-handle slider, in native controls).
function Range({ label, discipline, lo, hi, onChange }: { label: string; discipline: Discipline; lo: number; hi: number; onChange: (lo: number, hi: number) => void }) {
  const max = maxGradeFor(discipline);
  const opts = Array.from({ length: max + 1 }, (_, g) => <option key={g} value={g}>{gradeScaleLabel(g, discipline)}</option>);
  return (
    <div className="range-row">
      <Text type="label">{label}</Text>
      <select aria-label={`${label} from`} value={lo} onChange={(e) => onChange(Math.min(Number(e.target.value), hi), hi)}>{opts}</select>
      <span>to</span>
      <select aria-label={`${label} to`} value={hi} onChange={(e) => onChange(lo, Math.max(Number(e.target.value), lo))}>{opts}</select>
    </div>
  );
}

interface Props { isOpen: boolean; onClose: () => void; discipline: Discipline; filters: Filters; onChange: (f: Filters) => void; tags: Tag[] }

export function FilterSheet({ isOpen, onClose, discipline, filters: f, onChange, tags }: Props) {
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(o) => { if (!o) onClose(); }} label="Filters" padding={4}>
      <VStack gap={3}>
        <Heading level={2}>Filters</Heading>
        <Text type="label">Completion</Text>
        <div className="chip-row">
          <Chip active={f.completion.includes("completed")} onClick={() => set({ completion: toggle(f.completion, "completed") })}>Completed</Chip>
          <Chip active={f.completion.includes("uncompleted")} onClick={() => set({ completion: toggle(f.completion, "uncompleted") })}>Not Completed</Chip>
        </div>
        {discipline === "rope" && (
          <>
            <Text type="label">Type of climb</Text>
            <div className="chip-row">{CLIMB_TYPES.map((t: { id: string; label: string }) => <Chip key={t.id} active={f.climbTypes.includes(t.id)} onClick={() => set({ climbTypes: toggle(f.climbTypes, t.id) })}>{t.label}</Chip>)}</div>
          </>
        )}
        <Range label="Official grade" discipline={discipline} lo={f.gradeMin} hi={f.gradeMax} onChange={(lo, hi) => set({ gradeMin: lo, gradeMax: hi })} />
        <Range label="Community estimate" discipline={discipline} lo={f.estMin} hi={f.estMax} onChange={(lo, hi) => set({ estMin: lo, estMax: hi })} />
        <Text type="label">Hold type</Text>
        <div className="chip-row">{HOLD_TYPES.map((t: string) => <Chip key={t} active={f.holdTypes.includes(t)} onClick={() => set({ holdTypes: toggle(f.holdTypes, t) })}>{t}</Chip>)}</div>
        <Text type="label">{discipline === "rope" ? "Tape" : "Hold"} color</Text>
        <div className="chip-row">
          {HOLD_COLORS.map((c: string) => <Chip key={c} active={f.holdColors.includes(c)} onClick={() => set({ holdColors: toggle(f.holdColors, c) })} style={{ background: (HOLD_COLOR_HEX as any)[c], color: (HOLD_COLOR_TEXT as any)[c] }}>{c}</Chip>)}
        </div>
        <Text type="label">Style / tags</Text>
        <div className="chip-row">
          {[...tags].sort((a, b) => a.name.localeCompare(b.name)).map((t) => <Chip key={t.id} active={f.tagIds.includes(t.id)} onClick={() => set({ tagIds: toggle(f.tagIds, t.id) })}>{t.name}</Chip>)}
        </div>
        <Button variant="secondary" label="Clear filters" onClick={() => onChange(defaultFilters(discipline))} />
      </VStack>
    </BottomSheet>
  );
}
