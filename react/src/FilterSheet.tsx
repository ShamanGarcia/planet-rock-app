import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { PieChart } from "@mui/x-charts/PieChart";
import Slider from "@mui/material/Slider";
import { CLIMB_TYPES, HOLD_COLORS, HOLD_COLOR_HEX, HOLD_TYPES, gradeScaleLabel, maxGradeFor } from "@legacy/data/constants.js";
import type { Tag } from "./api";
import { defaultFilters, type Discipline, type Filters } from "./filters";
import { Chip } from "./ui";

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

// A two-handle slider that snaps to every grade on the scale (the old site's range slider, now MUI's discrete Slider).
function GradeSlider({ label, discipline, lo, hi, onChange }: { label: string; discipline: Discipline; lo: number; hi: number; onChange: (lo: number, hi: number) => void }) {
  const text = (g: number) => gradeScaleLabel(g, discipline);
  return (
    <div className="grade-slider">
      <div className="gs-head"><Text type="label">{label}</Text><span>{lo === hi ? text(lo) : `${text(lo)} – ${text(hi)}`}</span></div>
      <Slider
        value={[lo, hi]} min={0} max={maxGradeFor(discipline)} step={1} marks disableSwap
        valueLabelDisplay="auto" valueLabelFormat={text} getAriaValueText={text}
        getAriaLabel={(i) => `${label} ${i === 0 ? "from" : "to"}`}
        onChange={(_, v) => { const [a, b] = v as number[]; onChange(a, b); }}
        sx={{ color: "var(--accent, #BF2C37)", "& .MuiSlider-valueLabel": { background: "var(--accent, #BF2C37)", color: "#fff" } }}
      />
    </div>
  );
}

interface PieItem { id: string; label: string; on: string; off: string }

// One equal slice per option; tap a slice to switch it on or off (off = greyed). Nothing picked means no filter, so a
// pie starts all-on, and the last slice can't be switched off. Hover/press styling lives on [data-highlighted] / [data-faded] in app.css.
function PiePicker({ items, picked, onChange, labeled, title }: { items: PieItem[]; picked: string[]; onChange: (next: string[]) => void; labeled?: boolean; title: string }) {
  const all = items.map((i) => i.id);
  const on = picked.length ? picked : all;
  const flip = (id: string) => {
    const next = on.includes(id) ? on.filter((x) => x !== id) : [...on, id];
    if (!next.length) return;
    onChange(next.length === all.length ? [] : next);
  };
  return (
    <div className="filter-pie" role="group" aria-label={title}>
      <PieChart
        height={170} margin={{ top: 4, bottom: 4, left: 4, right: 4 }} hideLegend
        slotProps={{ tooltip: { trigger: "none" } }}
        series={[{
          data: items.map((i) => ({ id: i.id, value: 1, label: i.label, color: on.includes(i.id) ? i.on : i.off })),
          paddingAngle: 1, cornerRadius: 3, outerRadius: "100%",
          highlightScope: { highlight: "item", fade: "global" },
          ...(labeled ? { arcLabel: (d: { label?: string }) => d.label ?? "", arcLabelRadius: "62%" } : {}),
        }]}
        onItemClick={(_e, d) => flip(items[d.dataIndex].id)}
      />
      <div className="sr-only" role="group">
        {items.map((i) => <button key={i.id} type="button" aria-pressed={on.includes(i.id)} onClick={() => flip(i.id)}>{i.label}</button>)}
      </div>
    </div>
  );
}

const COLOR_ITEMS: PieItem[] = HOLD_COLORS.map((c: string) => ({ id: c, label: c, on: (HOLD_COLOR_HEX as Record<string, string>)[c], off: "#8a8f98" }));
const TYPE_ITEMS: PieItem[] = HOLD_TYPES.map((t: string) => ({ id: t, label: t, on: "#36454F", off: "#f5f5f5" })); // charcoal = on, white = off

interface Props { isOpen: boolean; onClose: () => void; discipline: Discipline; filters: Filters; onChange: (f: Filters) => void; tags: Tag[] }

export function FilterSheet({ isOpen, onClose, discipline, filters: f, onChange, tags }: Props) {
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(o) => { if (!o) onClose(); }} label="Filters" padding={4}>
      <VStack gap={3}>
        <Button variant="secondary" label="Clear filters" onClick={() => onChange(defaultFilters(discipline))} />
        <Heading level={2}>Filters</Heading>
        <Text type="label">Completion</Text>
        <div className="chip-row filter-chips full">
          <Chip active={f.completion.includes("completed")} onClick={() => set({ completion: toggle(f.completion, "completed") })}>Completed</Chip>
          <Chip active={f.completion.includes("uncompleted")} onClick={() => set({ completion: toggle(f.completion, "uncompleted") })}>Not Completed</Chip>
        </div>
        {discipline === "rope" && (
          <>
            <Text type="label">Type of climb</Text>
            <div className="chip-row filter-chips full">{CLIMB_TYPES.map((t: { id: string; label: string }) => <Chip key={t.id} active={f.climbTypes.includes(t.id)} onClick={() => set({ climbTypes: toggle(f.climbTypes, t.id) })}>{t.label}</Chip>)}</div>
          </>
        )}
        <GradeSlider label="Official grade" discipline={discipline} lo={f.gradeMin} hi={f.gradeMax} onChange={(lo, hi) => set({ gradeMin: lo, gradeMax: hi })} />
        <GradeSlider label="Community estimate" discipline={discipline} lo={f.estMin} hi={f.estMax} onChange={(lo, hi) => set({ estMin: lo, estMax: hi })} />
        <div className="pie-row">
          <div>
            <Text type="label">Hold type</Text>
            <PiePicker title="Hold type" items={TYPE_ITEMS} picked={f.holdTypes} onChange={(holdTypes) => set({ holdTypes })} labeled />
          </div>
          <div>
            <Text type="label">{discipline === "rope" ? "Tape" : "Hold"} color</Text>
            <PiePicker title={`${discipline === "rope" ? "Tape" : "Hold"} color`} items={COLOR_ITEMS} picked={f.holdColors} onChange={(holdColors) => set({ holdColors })} />
          </div>
        </div>
        <Text type="label">Style / tags</Text>
        <div className="chip-row filter-chips">
          {[...tags].sort((a, b) => a.name.localeCompare(b.name)).map((t) => <Chip key={t.id} active={f.tagIds.includes(t.id)} onClick={() => set({ tagIds: toggle(f.tagIds, t.id) })}>{t.name}</Chip>)}
        </div>
      </VStack>
    </BottomSheet>
  );
}
