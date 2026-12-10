import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import {
  CLIMB_TYPES, CLIMB_TYPE_LABELS, HOLD_COLOR_HEX, HOLD_COLOR_TEXT, HOLD_TYPES, ROPE_BASE_GRADES,
  disciplineOf, formatEstimate, formatGrade, gradeScaleLabel, routeLabel,
} from "@legacy/data/constants.js";
import { addedAgo } from "@legacy/utils.js";
import { api, mediaUrl, type Route } from "./api";
import { RadarChart } from "./charts";
import { useSession } from "./session";
import { Chip, ColorChips, Dropdown, GradePick } from "./ui";
import { Px } from "./Px";
import { usePlaySendCounter } from "./SendCounter";

// Port of js/views/routeDetail.js: grades, tags, send, who sent it, gallery, project star, adjust and delete.
// Grade picks save at once (the legacy drawer holds them until it closes, to avoid refreshing under the thumb).
const EASE_OUT = [0.32, 0.72, 0, 1] as const;
const DELETE_PASSWORD = "TAKEAWAY"; // same shared password the legacy app asks for before pulling a climb off the map

interface Props { routeId: string | null; onClose: () => void; onChanged: () => void }

export function RouteDetail({ routeId, onClose, onChanged }: Props) {
  const { user } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["route", routeId], queryFn: () => api.routeDetail(routeId!), enabled: !!routeId });
  const tagsQ = useQuery({ queryKey: ["tags"], queryFn: api.tags, enabled: !!routeId });
  const friendsQ = useQuery({ queryKey: ["friends"], queryFn: api.friends, enabled: !!routeId });
  const meQ = useQuery({ queryKey: ["me", user.id], queryFn: () => api.me(user.id) });
  const mediaQ = useQuery({ queryKey: ["media", routeId], queryFn: () => api.media(routeId!), enabled: !!routeId });

  const [panel, setPanel] = useState<"none" | "dist" | "gallery" | "adjust">("none");
  const [sentClicks, setSentClicks] = useState(0);
  const [msg, setMsg] = useState("");
  const [tagPick, setTagPick] = useState("");
  const [tagNew, setTagNew] = useState("");
  const [armed, setArmed] = useState(false); // Log Send tapped once: the button now says "Send it"
  const [flash, setFlash] = useState(false);
  const [uploading, setUploading] = useState(false);
  const vidRef = useRef<HTMLInputElement>(null);
  const playCounter = usePlaySendCounter();

  useEffect(() => { setPanel("none"); setSentClicks(0); setMsg(""); setTagPick(""); setTagNew(""); setArmed(false); setFlash(false); }, [routeId]);

  const d = q.data, r = d?.route;
  const discipline = r ? disciplineOf(r) : "boulder";
  const rope = discipline === "rope";
  const isProject = !!routeId && !!meQ.data?.projectIds?.includes(routeId);

  const senders = useMemo(() => {
    const friendIds = new Set((friendsQ.data || []).map((f) => f.id));
    return (d?.senders || []).filter((s) => s.id !== user.id).sort((a, b) => (friendIds.has(a.id) === friendIds.has(b.id) ? a.name.localeCompare(b.name) : friendIds.has(a.id) ? -1 : 1));
  }, [d?.senders, friendsQ.data, user.id]);
  const availableTags = useMemo(() => (tagsQ.data || []).filter((t) => !d?.route.tags.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name)), [tagsQ.data, d?.route.tags]);

  const reload = () => { q.refetch(); onChanged(); };
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); setMsg(""); reload(); } catch (e) { setMsg((e as Error).message); } };
  const close = () => { setPanel("none"); onClose(); };

  async function toggleProject() {
    const ids = (meQ.data?.projectIds || []).filter((id) => id !== routeId);
    await run(() => api.setProjects(user.id, isProject ? ids : [...ids, routeId!]));
    qc.invalidateQueries({ queryKey: ["me", user.id] });
  }
  async function addTag() {
    const names = [tagPick && tagsQ.data?.find((t) => t.id === tagPick)?.name, tagNew.trim()].filter(Boolean) as string[];
    if (!names.length) return;
    if (tagNew.trim() && tagsQ.data?.some((t) => t.name.toLowerCase() === tagNew.trim().toLowerCase())) { setMsg("Already a tag!"); return; }
    await run(async () => { for (const n of names) await api.addTag(r!.id, n); });
    setTagPick(""); setTagNew("");
    qc.invalidateQueries({ queryKey: ["tags"] });
  }
  // Two steps: Log Send arms it ("Send it"), Send it logs, closes the drawer and plays the counter.
  async function sendIt() {
    if (d!.mySends > 0 && !flash) { setSentClicks((n) => n + 1); return; }
    if (!armed) { setArmed(true); return; }
    try {
      await api.logSend(r!.id, flash, isProject); // sending a project finishes it
      qc.invalidateQueries({ queryKey: ["me", user.id] });
      qc.invalidateQueries({ queryKey: ["log", user.id] });
      qc.invalidateQueries({ queryKey: ["stats", user.id] });
      onChanged();
      close();
      playCounter(user.id);
    } catch (e) { setMsg((e as Error).message); }
  }
  async function addMedia(file: File | undefined) {
    if (!file) return;
    setUploading(true); setMsg("Uploading…");
    try { await api.uploadMedia(r!.id, file); setMsg("Added to the gallery"); mediaQ.refetch(); setPanel("gallery"); }
    catch (e) { setMsg((e as Error).message); }
    finally { setUploading(false); }
  }

  return (
    <BottomSheet isOpen={!!routeId} onOpenChange={(o) => { if (!o) close(); }} label="Route details" padding={4}>
      {!r || !d ? <Spinner /> : (
        <VStack gap={3}>
          {rope && r.routeTitle && <Text color="secondary">{r.routeTitle}{r.setterInitials ? ` by ${r.setterInitials}` : ""}</Text>}
          <HStack gap={2} align="center" justify="between">
            <div>
              <Heading level={2}>{routeLabel(r)}</Heading>
              <Text color="secondary">{addedAgo(r.createdAt)}{!r.active && " · Retired"}</Text>
            </div>
            <div className="drawer-tools">
              <button type="button" className={`mini-btn project-btn ${isProject ? "on" : ""}`} aria-pressed={isProject} aria-label="Mark as a project" title="Project" onClick={toggleProject}><span className="pb-text">PROJECT</span><Px name="star" /></button>
              <input ref={vidRef} type="file" accept="video/*,image/*" hidden onChange={(e) => { addMedia(e.target.files?.[0]); e.target.value = ""; }} />
              <button type="button" className="mini-btn" aria-label="Add a video" title="Add a video" disabled={uploading} onClick={() => vidRef.current?.click()}><Px name="video" /></button>
              <button type="button" className={`mini-btn ${panel === "gallery" ? "on" : ""}`} aria-label={`Gallery${mediaQ.data?.length ? ` (${mediaQ.data.length})` : ""}`} title="Gallery" onClick={() => setPanel(panel === "gallery" ? "none" : "gallery")}><Px name="gallery" /></button>
              <button type="button" className={`mini-btn ${panel === "adjust" ? "on" : ""}`} aria-label="Adjust route" title="Adjust" onClick={() => setPanel(panel === "adjust" ? "none" : "adjust")}><Px name="wrench" /></button>
            </div>
          </HStack>
          {msg && <Text color="secondary" role="alert">{msg}</Text>}

          {/* Gallery and Adjust unfold right under the buttons that open them; switching between them cross-fades. */}
          <AnimatePresence initial={false}>
            {(panel === "gallery" || panel === "adjust") && (
              <motion.div key={panel} className="reveal"
                initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1, transition: { duration: 0.26, ease: EASE_OUT } }}
                exit={{ height: 0, opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }}>
                {panel === "gallery" ? (
                  <div className="gallery">
                    {!mediaQ.data?.length && <Text color="secondary">No photos or videos yet. Use the video button above to add one.</Text>}
                    {mediaQ.data?.map((m) => m.type === "video"
                      ? <video key={m.id} src={mediaUrl(m.url)} poster={m.posterUrl ? mediaUrl(m.posterUrl) : undefined} controls playsInline preload="metadata" />
                      : <img key={m.id} src={mediaUrl(m.url)} alt="" loading="lazy" />)}
                  </div>
                ) : <AdjustForm route={r} rope={rope} onSaved={() => { setPanel("none"); reload(); }} onDeleted={() => { onChanged(); close(); }} />}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="grade-badges">
            <div className="grade-badge static" style={{ background: HOLD_COLOR_HEX[r.holdColor as keyof typeof HOLD_COLOR_HEX], color: HOLD_COLOR_TEXT[r.holdColor as keyof typeof HOLD_COLOR_TEXT] }}>
              <small>Official Grade</small><strong>{formatGrade(r.officialGrade, discipline)}</strong>{r.holdType && <small>{r.holdType}</small>}
            </div>
            <button type="button" className="grade-badge" aria-label="View grade distribution" onClick={() => setPanel(panel === "dist" ? "none" : "dist")}>
              <small>Community Estimate</small><strong>{d.communityGrade === null ? "—" : formatEstimate(d.communityGrade, discipline)}</strong><small>click for details</small>
            </button>
          </div>
          {panel === "dist" && (
            d.gradeDistribution.some((c) => c > 0)
              ? <div className="chart-box"><RadarChart {...(rope
                ? { labels: ROPE_BASE_GRADES.map((b: number) => `5.${b}`), data: ROPE_BASE_GRADES.map((_: number, i: number) => d.gradeDistribution.slice(i * 3, i * 3 + 3).reduce((a, b) => a + b, 0)) }
                : { labels: d.gradeDistribution.map((_, g) => gradeScaleLabel(g, discipline)), data: d.gradeDistribution })} /></div>
              : <Text color="secondary">No community estimate yet</Text>
          )}

          <div className="grade-controls">
            <label><Text type="label">Official grade</Text>
              <GradePick discipline={discipline} value={r.officialGrade} none="Ungraded" title="Official grade" onChange={(g) => run(() => api.updateRoute(r.id, { officialGrade: g }))} />
            </label>
            <label><Text type="label">Your estimate</Text>
              <GradePick discipline={discipline} value={d.myEstimate} placeholder="Select grade" title="Your estimate" onChange={(g) => g !== null && run(() => api.estimate(r.id, g))} />
            </label>
          </div>

          <Heading level={3}>Route tags</Heading>
          <div className="chip-row">
            {rope && (r.climbTypes || []).map((t) => <span key={t} className="chip static">{CLIMB_TYPE_LABELS[t] || t}</span>)}
            {d.tagDetails.map((t) => <span key={t.tagId} className="chip static">{t.name}</span>)}
            {!d.tagDetails.length && !(rope && r.climbTypes?.length) && <Text color="secondary">No tags yet — be the first to add one.</Text>}
          </div>
          <div className="add-tag-row">
            <Dropdown title="Add existing tag" placeholder="Add existing tag…" value={tagPick} onChange={setTagPick} options={availableTags.map((t) => ({ value: t.id, label: t.name }))} />
            <input aria-label="Propose a new tag" placeholder="Or propose a new tag…" value={tagNew} onChange={(e) => setTagNew(e.target.value)} />
            <Button size="sm" variant="secondary" label="Add" onClick={addTag} />
          </div>

          <div className="log-row-big">
            <button type="button" className={`flash-toggle ${flash ? "on" : ""}`} aria-pressed={flash} aria-label="Flash" title="Flash" onClick={() => setFlash(!flash)}><Px name="flash" size={26} /></button>
            <button type="button" className={`log-big ${d.mySends > 0 && !flash ? "done" : ""}`} disabled={!r.active} onClick={sendIt}>
              {d.mySends > 0 && !flash ? "SENT!" : armed ? "Send it" : "Log Send"}
            </button>
          </div>
          {sentClicks >= 3 && <Text color="secondary">You can delete sends in the climbing log.</Text>}

          <Heading level={3}>Climbers who've sent this</Heading>
          {senders.length
            ? <div className="chip-row">{senders.map((s) => <span key={s.id} className="chip static" style={s.accentColor ? { background: s.accentColor, color: "#fff" } : undefined}>{s.name}</span>)}</div>
            : <Text color="secondary">No one has sent this yet.</Text>}

        </VStack>
      )}
    </BottomSheet>
  );
}

// Fix a route's color (tape on rope), hold type and, on rope, climb types, name and setter; or take the climb off the map.
function AdjustForm({ route, rope, onSaved, onDeleted }: { route: Route; rope: boolean; onSaved: () => void; onDeleted: () => void }) {
  const [color, setColor] = useState(route.holdColor);
  const [holdType, setHoldType] = useState(route.holdType);
  const [types, setTypes] = useState<string[]>(route.climbTypes || []);
  const [title, setTitle] = useState(route.routeTitle || "");
  const [initials, setInitials] = useState(route.setterInitials || "");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const toggleType = (id: string) => setTypes((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  async function save() {
    try {
      await api.updateRoute(route.id, {
        holdColor: color, holdType, holdTypes: [holdType],
        ...(rope ? { climbTypes: CLIMB_TYPES.map((t: { id: string }) => t.id).filter((id: string) => types.includes(id)), routeTitle: title.trim(), setterInitials: initials.trim() } : {}),
      });
      onSaved();
    } catch (e) { setErr((e as Error).message); }
  }
  async function del() {
    if (pw !== DELETE_PASSWORD) { setErr("Type the password to delete this climb."); return; }
    try { await api.deleteRoute(route.id, pw); onDeleted(); } catch (e) { setErr((e as Error).message); }
  }

  return (
    <VStack gap={2} className="adjust">
      <Heading level={3}>Adjust route</Heading>
      {err && <Text color="secondary" role="alert">{err}</Text>}
      <Text type="label">{rope ? "Tape" : "Hold"} color</Text>
      <ColorChips value={color} onPick={setColor} />
      <Text type="label">Hold type</Text>
      <div className="chip-row">{HOLD_TYPES.map((t: string) => <Chip key={t} active={holdType === t} onClick={() => setHoldType(t)}>{t}</Chip>)}</div>
      {rope && (
        <>
          <Text type="label">Type of climb</Text>
          <div className="chip-row">{CLIMB_TYPES.map((t: { id: string; label: string }) => <Chip key={t.id} active={types.includes(t.id)} onClick={() => toggleType(t.id)}>{t.label}</Chip>)}</div>
          <input aria-label="Route name" maxLength={60} placeholder="Route name" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input aria-label="Setter initials" maxLength={4} placeholder="Setter initials" value={initials} style={{ textTransform: "uppercase" }} onChange={(e) => setInitials(e.target.value)} />
        </>
      )}
      <Button variant="primary" label="Save" onClick={save} />
      <Text color="secondary">Delete this climb — removes it from the map for everyone and can't be undone.</Text>
      <HStack gap={2}>
        <input aria-label="Delete password" type="password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <Button variant="secondary" label="Delete This Climb" onClick={del} />
      </HStack>
    </VStack>
  );
}
