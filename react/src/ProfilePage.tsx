import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { HOLD_TYPES, gradeScaleLabel, formatGrade } from "@legacy/data/constants.js";
import { compressImageFile } from "@legacy/utils.js";
import { api, type User, type UserStats } from "./api";
import { useSession } from "./session";
import { Avatar, Chip, Dropdown, ColorPicker } from "./ui";
import { ADMIN_PASSWORD, unlockAdmin } from "./admin";
import { PasswordModal } from "./Modal";

// Where the in-app "Send a suggestion" note goes (same address as the legacy site).
const SUGGESTION_EMAIL = "shamangarc@gmail.com";

export function climbingExperience(start?: string | null) {
  if (!start) return null;
  const months = Math.max(0, Math.round((Date.now() - new Date(start).getTime()) / (1000 * 60 * 60 * 24 * 30.4)));
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} climbing`;
  const y = Math.floor(months / 12), m = months % 12;
  return `${y} yr${y === 1 ? "" : "s"}${m ? ` ${m} mo` : ""} climbing`;
}

// The stat tiles shared by your profile and a friend's.
export function StatTiles({ stats }: { stats: UserStats }) {
  const rope = stats.rope?.totalClimbs || 0;
  return (
    <div className="stat-tiles four">
      <div><strong>{stats.totalClimbs + rope}</strong><small>Total Climbs</small></div>
      <div><strong>{stats.highestGrade === null ? "—" : formatGrade(stats.highestGrade)}</strong><small>{rope ? "Highest Boulder" : "Highest Grade"}</small></div>
      {rope > 0 && <div><strong>{stats.rope.highestGrade === null ? "—" : formatGrade(stats.rope.highestGrade, "rope")}</strong><small>Highest Rope</small></div>}
      <div><strong>{stats.favoriteStyleCalculated || "—"}</strong><small>Favorite Style</small></div>
      <div><strong>{stats.favoriteHoldTypeCalculated || "—"}</strong><small>Most Climbed Hold</small></div>
    </div>
  );
}

export const InfoRows = ({ user }: { user: User }) => (
  <div>
    {user.age != null && <div className="info-row"><span>Age</span><span>{user.age}</span></div>}
    {user.hometown && <div className="info-row"><span>Hometown</span><span>{user.hometown}</span></div>}
    {user.climbingShoe && <div className="info-row"><span>Climbing Shoe</span><span>{user.climbingShoe}</span></div>}
    <div className="info-row"><span>Favorite Hold Type</span><span>{user.favoriteHoldType || "—"}</span></div>
    <div className="info-row"><span>Self-Reported Highest Grade</span><span>{user.selfReportedHighestGrade != null ? formatGrade(user.selfReportedHighestGrade) : "—"}</span></div>
  </div>
);

export function ProfilePage() {
  const { user, setUser, logout } = useSession();
  const [editing, setEditing] = useState(false);
  const [photo, setPhoto] = useState<string | undefined>(undefined); // undefined = keep, "" = remove
  const [f, setF] = useState({ name: "", age: "", hometown: "", since: "", shoe: "", hold: "", grade: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [askAdmin, setAskAdmin] = useState(false);
  const saveTimer = useRef<number>(0);
  const nav = useNavigate();
  const statsQ = useQuery({ queryKey: ["stats", user.id], queryFn: () => api.stats(user.id) });

  const shownUser = { ...user, profilePicture: photo === undefined ? user.profilePicture : photo || null };
  const exp = climbingExperience(user.climbingStartDate);
  const hidden = user.hiddenTabs || [];

  const patch = async (p: Record<string, unknown>) => {
    try { setUser(await api.updateUser(user.id, p)); } catch (e) { setMsg((e as Error).message); }
  };

  // The whole app follows the accent color as you pick it; the save is debounced so dragging doesn't spam the server.
  function pickAccent(hex: string) {
    setUser({ ...user, accentColor: hex });
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { api.updateUser(user.id, { accentColor: hex }).catch((e) => setMsg((e as Error).message)); }, 400);
  }

  function startEdit() {
    setF({
      name: user.name, age: user.age != null ? String(user.age) : "", hometown: user.hometown || "", since: user.climbingStartDate || "",
      shoe: user.climbingShoe || "", hold: user.favoriteHoldType || "", grade: user.selfReportedHighestGrade != null ? String(user.selfReportedHighestGrade) : "",
    });
    setPhoto(undefined);
    setEditing(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setUser(await api.updateUser(user.id, {
        name: f.name.trim() || user.name, age: f.age ? Number(f.age) : null, hometown: f.hometown || null,
        climbingStartDate: f.since || null, climbingShoe: f.shoe || null, favoriteHoldType: f.hold || null,
        selfReportedHighestGrade: f.grade !== "" ? Number(f.grade) : null,
        profilePicture: photo === undefined ? user.profilePicture ?? null : photo || null,
      }));
      setEditing(false); setMsg("Profile updated");
    } catch (err) { setMsg((err as Error).message); }
    finally { setBusy(false); }
  }

  const suggest = () => {
    const text = window.prompt("Comments, ideas, or something that's not working right:");
    if (text?.trim()) location.href = `mailto:${SUGGESTION_EMAIL}?subject=${encodeURIComponent("MATCHBOOK suggestion")}&body=${encodeURIComponent(`${text.trim()}\n\n— ${user.name}`)}`;
  };

  return (
    <div className="page">
      <VStack gap={3}>
        <Heading level={2}>Profile</Heading>
        {msg && <Text color="secondary" role="status">{msg}</Text>}

        <section className="panel">
          <HStack gap={3} align="center">
            <Avatar user={shownUser} size={64} />
            <div>
              <Heading level={3}>{user.name}</Heading>
              <Text color="secondary">{user.hometown || "Hometown not set"}{exp ? ` · ${exp}` : ""}</Text>
            </div>
          </HStack>

          {!editing ? (
            <VStack gap={2} className="profile-info">
              <InfoRows user={user} />
              <Button variant="secondary" label="Edit Profile" onClick={startEdit} />
            </VStack>
          ) : (
            <form onSubmit={save}>
              <VStack gap={3}>
                <HStack gap={2}>
                  <label className="btn-file">
                    <input type="file" accept="image/*" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (file) setPhoto(await compressImageFile(file, { maxDim: 400 })); }} />
                    <span className="chip">Choose Photo</span>
                  </label>
                  {(photo ?? user.profilePicture) && <Chip onClick={() => setPhoto("")}>Remove Photo</Chip>}
                </HStack>
                <TextInput label="Name" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
                <div className="picker-scope">
                  <Text weight="semibold">Accent color</Text>
                  <ColorPicker color={user.accentColor || "#bf2c37"} onChange={pickAccent} />
                </div>
                <div className="form-grid">
                  <label>Age<input type="number" min={0} max={120} value={f.age} onChange={(e) => setF({ ...f, age: e.target.value })} /></label>
                  <TextInput label="Hometown" value={f.hometown} onChange={(v) => setF({ ...f, hometown: v })} />
                  <label>Climbing Since<input type="date" value={f.since} onChange={(e) => setF({ ...f, since: e.target.value })} /></label>
                  <TextInput label="Climbing Shoe" value={f.shoe} onChange={(v) => setF({ ...f, shoe: v })} />
                  <label>Favorite Hold Type
                    <Dropdown title="Favorite hold type" none="None" placeholder="—" value={f.hold} onChange={(v) => setF({ ...f, hold: v })} options={HOLD_TYPES.map((h: string) => ({ value: h, label: h }))} />
                  </label>
                  <label>Highest Grade Achieved
                    <Dropdown title="Highest grade" none="None" placeholder="—" value={f.grade} onChange={(v) => setF({ ...f, grade: v })} options={Array.from({ length: 13 }, (_, g) => ({ value: String(g), label: gradeScaleLabel(g) }))} />
                  </label>
                </div>
                <Text color="secondary">All fields are optional.</Text>
                <HStack gap={2}>
                  <Button type="submit" variant="primary" label="Save" isLoading={busy} />
                  <Button variant="ghost" label="Cancel" onClick={() => { setEditing(false); setPhoto(undefined); }} />
                </HStack>
              </VStack>
            </form>
          )}
        </section>

        <section className="panel">
          <VStack gap={2}>
            <Heading level={4}>Your Stats</Heading>
            {statsQ.data ? <StatTiles stats={statsQ.data} /> : <Text color="secondary">{statsQ.isError ? "Couldn't load stats." : "Loading…"}</Text>}
            <Link to="/log"><Button variant="primary" label="View Climbing Log" /></Link>
          </VStack>
        </section>

        <section className="panel">
          <VStack gap={3}>
            <Heading level={4}>Settings</Heading>
            <div>
              <Text weight="semibold">Privacy</Text>
              <div className="chip-row">
                <Chip active={!!user.privacy?.profilePublic} onClick={() => patch({ privacy: { ...user.privacy, profilePublic: !user.privacy?.profilePublic } })}>Public Profile</Chip>
                <Chip active={!!user.privacy?.logPublic} onClick={() => patch({ privacy: { ...user.privacy, logPublic: !user.privacy?.logPublic } })}>Friends Can View My Log</Chip>
              </div>
            </div>
            <div>
              <Text weight="semibold">Navigation Bar</Text>
              <div className="chip-row">
                {([["reel", "Clips"], ["friends", "Friends"]] as const).map(([tab, label]) => (
                  <Chip key={tab} active={!hidden.includes(tab)} onClick={() => patch({ hiddenTabs: hidden.includes(tab) ? hidden.filter((t) => t !== tab) : [...hidden, tab] })}>{label}</Chip>
                ))}
              </div>
            </div>
            <Button variant="secondary" label="Send a Suggestion" onClick={suggest} />
            <Button variant="secondary" label="Admin Controls" onClick={() => setAskAdmin(true)} />
          </VStack>
        </section>

        <Button variant="secondary" label="Log Out" onClick={logout} />
        <PasswordModal open={askAdmin} onClose={() => setAskAdmin(false)} title="Admin Controls" message="Enter the admin password to continue." expected={ADMIN_PASSWORD} confirmLabel="UNLOCK"
          onConfirm={() => { unlockAdmin(); nav("/admin"); }} />
      </VStack>
    </div>
  );
}
