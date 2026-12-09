import { useEffect, useState } from "react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { CLIMB_TYPES, HOLD_TYPES, formatGrade } from "@legacy/data/constants.js";
import { api, type Route, type Tag } from "./api";
import type { Discipline } from "./filters";
import { Chip, ColorChips, GradeSelect } from "./ui";

// Port of js/components/addRoute.js: pick color, hold type, grade and tags for a spot the climber tapped.
// (Attaching a photo on creation isn't ported yet; photos still upload from the main site.)
export interface Placement { mapX: number; mapY: number; wallSection: string; discipline: Discipline; areaName: string }
interface Props { placement: Placement | null; gymId: string; tags: Tag[]; onClose: () => void; onCreated: (r: Route) => void }

export function AddRouteSheet({ placement, gymId, tags, onClose, onCreated }: Props) {
  const [color, setColor] = useState<string | null>(null);
  const [holdType, setHoldType] = useState<string | null>(null);
  const [grade, setGrade] = useState<number | null>(null);
  const [climbTypes, setClimbTypes] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [setter, setSetter] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState<string[]>([]); // tags proposed here, created with the route
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setColor(null); setHoldType(null); setGrade(null); setClimbTypes([]); setTitle(""); setSetter("");
    setPicked([]); setExtra([]); setDraft(""); setBusy(false); setError("");
  }, [placement]);

  if (!placement) return <BottomSheet isOpen={false} onOpenChange={() => {}} label="Add a new route"><span /></BottomSheet>;
  const d = placement.discipline, rope = d === "rope";
  const allNames = [...tags.map((t) => t.name), ...extra].sort((a, b) => a.localeCompare(b));
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  function addDraft() {
    const name = draft.trim();
    if (!name) return;
    if (allNames.some((n) => n.toLowerCase() === name.toLowerCase())) { setError("Already a tag!"); return; }
    setExtra([...extra, name]); setPicked([...picked, name]); setDraft(""); setError("");
  }
  async function submit() {
    if (!color) { setError(`Pick the ${rope ? "tape" : "hold"} color.`); return; }
    if (!holdType) { setError("Pick the primary hold type."); return; }
    setBusy(true); setError("");
    try {
      const route = await api.createRoute({
        gymId, discipline: d,
        ...(rope ? { climbTypes: CLIMB_TYPES.map((t: { id: string }) => t.id).filter((id: string) => climbTypes.includes(id)), routeTitle: title.trim(), setterInitials: setter.trim() } : {}),
        wallSection: placement!.wallSection, mapX: placement!.mapX, mapY: placement!.mapY,
        holdColor: color, holdType, holdTypes: [holdType], officialGrade: grade, tags: picked,
      });
      onCreated(route);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <BottomSheet isOpen onOpenChange={(o) => { if (!o) onClose(); }} label="Add a new route" padding={4}>
      <VStack gap={3}>
        <Heading level={2}>{color ? `${color} ${grade === null ? "(Ungraded)" : formatGrade(grade, d)}` : "New Route"}</Heading>
        <Text color="secondary">Placed on {placement.areaName}</Text>
        {error && <Text color="secondary" role="alert">{error}</Text>}
        {rope && (
          <>
            <Text type="label">Type of climb</Text>
            <div className="chip-row">{CLIMB_TYPES.map((t: { id: string; label: string }) => <Chip key={t.id} active={climbTypes.includes(t.id)} onClick={() => setClimbTypes(toggle(climbTypes, t.id))}>{t.label}</Chip>)}</div>
          </>
        )}
        <Text type="label">{rope ? "Tape" : "Hold"} color</Text>
        <ColorChips value={color} onPick={setColor} />
        <Text type="label">Hold type</Text>
        <div className="chip-row">{HOLD_TYPES.map((t: string) => <Chip key={t} active={holdType === t} onClick={() => setHoldType(t)}>{t}</Chip>)}</div>
        {rope && (
          <div className="range-row">
            <input aria-label="Route name (optional)" placeholder="Route name (optional)" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
            <input aria-label="Setter initials" placeholder="Setter" maxLength={4} value={setter} style={{ textTransform: "uppercase", width: 80 }} onChange={(e) => setSetter(e.target.value.toUpperCase())} />
          </div>
        )}
        <label><Text type="label">Official grade (optional)</Text>
          <GradeSelect discipline={d} value={grade} none="Ungraded" label="Official grade" onChange={setGrade} />
        </label>
        <Text type="label">Tags</Text>
        <div className="chip-row">{allNames.map((n) => <Chip key={n} active={picked.includes(n)} onClick={() => setPicked(toggle(picked, n))}>{n}</Chip>)}</div>
        <div className="add-tag-row">
          <input aria-label="Propose a new tag" placeholder="Propose a new tag…" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <Button size="sm" variant="secondary" label="Add" onClick={addDraft} />
        </div>
        <Button variant="primary" label="Add Route to Gym" isLoading={busy} onClick={submit} />
        <Button variant="ghost" label="Cancel" onClick={onClose} />
      </VStack>
    </BottomSheet>
  );
}
