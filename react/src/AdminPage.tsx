import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, animate, motion } from "motion/react";
import { LineChart } from "@mui/x-charts/LineChart";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import {
  DISCIPLINES, DISCIPLINE_LABELS, HOLD_COLORS, HOLD_COLOR_HEX, disciplineOf, formatGrade, gradeScaleLabel, maxGradeFor, sectionsFor,
} from "@legacy/data/constants.js";
import { formatDate, weekWindow, weekWindowLabel } from "@legacy/utils.js";
import { api, type AdminUser, type Route } from "./api";
import { ADMIN_DELETE_PASSWORD, ADMIN_PASSWORD, useAdmin } from "./admin";
import { Modal, PasswordModal } from "./Modal";
import { Dropdown } from "./ui";
import { LogPage } from "./LogPage";
import { useSession } from "./session";

// Admin dashboard: everything the old site's Admin screen has (stat tiles, users over time, Users / Tags / Climbs / Feed
// tabs, per-user log, password-gated deletes), with tiles that count up, a sliding tab marker and staggered rows.
const TABS = [["users", "Users"], ["tags", "Tags"], ["climbs", "Climbs"], ["feed", "Feed"]] as const;
type Tab = (typeof TABS)[number][0];
const EASE = [0.32, 0.72, 0, 1] as const;

const ALL_SECTIONS: { id: string; name: string }[] = DISCIPLINES.flatMap((d: string) => sectionsFor(d));
const sectionName = (id?: string | null) => (id ? ALL_SECTIONS.find((s) => s.id === id)?.name ?? id.replace(/-/g, " ") : "");
const splitName = (name: string) => { const p = (name || "").trim().split(/\s+/); return { first: p[0] || "—", last: p.slice(1).join(" ") || "—" }; };

function CountUp({ value }: { value: number }) {
  const [n, setN] = useState(0);
  useEffect(() => { const c = animate(0, value, { duration: 0.9, ease: EASE, onUpdate: (v) => setN(Math.round(v)) }); return () => c.stop(); }, [value]);
  return <>{n}</>;
}

function Dashboard() {
  const { user } = useSession();
  const q = useQuery({ queryKey: ["admin", "stats"], queryFn: () => api.adminStats(ADMIN_PASSWORD), staleTime: 0, refetchOnMount: "always" });
  const [offset, setOffset] = useState(0); // 3-month windows back from now
  const s = q.data;
  const weeks = useMemo(() => weekWindow(offset) as Date[], [offset]);
  if (q.isError) return <Text color="secondary">Couldn't load the dashboard.</Text>;
  if (!s) return <Text color="secondary">Loading…</Text>;
  // Cumulative: every signup before the end of each week.
  const totals = weeks.map((w) => { const end = new Date(w); end.setDate(end.getDate() + 7); return s.signupDates.filter((d) => new Date(d) < end).length; });
  const firstWeek = s.signupDates.length ? new Date(s.signupDates[0]) : null;
  const tiles: [number, string][] = [[s.totalUsers, "Total Users"], [s.usersThisWeek, "New Users (7 days)"], [s.totalSends, "Total Sends"], [s.sendsThisWeek, "Sends (7 days)"]];
  return (
    <>
      <div className="admin-tiles">
        {tiles.map(([v, label], i) => (
          <motion.div key={label} className="admin-tile" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.06, duration: 0.3, ease: EASE } }}>
            <strong><CountUp value={v} /></strong><span>{label}</span>
          </motion.div>
        ))}
      </div>
      <motion.div className="panel admin-chart" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.28, duration: 0.3, ease: EASE } }}>
        <div className="admin-chart-head">
          <div><Heading level={4}>Users Over Time</Heading><Text color="secondary">Total registered users, by week · {weekWindowLabel(weeks)}</Text></div>
          <div className="admin-pager">
            <button type="button" aria-label="Previous 3 months" disabled={!firstWeek || weeks[0] <= firstWeek} onClick={() => setOffset(offset + 1)}>‹</button>
            <button type="button" aria-label="Next 3 months" disabled={offset === 0} onClick={() => setOffset(offset - 1)}>›</button>
          </div>
        </div>
        <div className="chart-box">
          <LineChart xAxis={[{ scaleType: "point", data: weeks.map((w) => `${w.getMonth() + 1}/${w.getDate()}`) }]} yAxis={[{ min: 0 }]}
            series={[{ data: totals, area: true, curve: "monotoneX", color: user.accentColor || "#BF2C37" }]} hideLegend />
        </div>
      </motion.div>
    </>
  );
}

function Rows({ children, empty }: { children: ReactNode[]; empty: string }) {
  return children.length ? <div className="admin-rows">{children}</div> : <Text color="secondary">{empty}</Text>;
}
const rowAnim = (i: number) => ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, transition: { delay: Math.min(i, 10) * 0.025, duration: 0.22, ease: EASE } } });

function UsersTab() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "users"], queryFn: () => api.adminUsers(ADMIN_PASSWORD), staleTime: 0, refetchOnMount: "always" });
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<AdminUser | null>(null);
  const [del, setDel] = useState(false);
  const [toast, setToast] = useState("");
  const shown = (q.data || []).filter((u) => { const t = query.trim().toLowerCase(); return !t || u.name.toLowerCase().includes(t) || u.email.toLowerCase().includes(t); });
  const { first, last } = splitName(sel?.name || "");
  return (
    <>
      <input className="admin-search" type="text" placeholder="Search by name or email…" value={query} onChange={(e) => setQuery(e.target.value)} />
      {q.isError && <Text color="secondary">Couldn't load users.</Text>}
      <Rows empty="No users match.">{shown.map((u, i) => (
        <motion.button key={u.id} type="button" className="admin-row" {...rowAnim(i)} onClick={() => setSel(u)}><span className="k">{u.name}</span><span className="v">{u.email}</span></motion.button>
      ))}</Rows>
      {toast && <Text color="secondary" role="status">{toast}</Text>}
      <Modal open={!!sel && !del} onClose={() => setSel(null)} title={sel?.name || ""}>
        <div className="admin-info">
          <div><span>First Name</span><b>{first}</b></div><div><span>Last Name</span><b>{last}</b></div>
          <div><span>Email</span><b>{sel?.email}</b></div><div><span>Registered</span><b>{sel ? formatDate(sel.createdAt) : ""}</b></div>
        </div>
        <button type="button" className="btn-block outline" onClick={() => { const id = sel!.id; setSel(null); nav(`/admin/users/${id}/log`); }}>View Climbing Log</button>
        <button type="button" className="btn-block danger" onClick={() => setDel(true)}>Delete Account</button>
        <button type="button" className="btn-block ghost" onClick={() => setSel(null)}>Close</button>
      </Modal>
      <PasswordModal open={!!sel && del} onClose={() => setDel(false)} title="Delete Account" message={`Permanently delete ${sel?.name}'s account? This can't be undone.`}
        expected={ADMIN_DELETE_PASSWORD} confirmLabel="DELETE" danger
        onConfirm={async (pw) => { await api.adminDeleteUser(sel!.id, pw); qc.invalidateQueries({ queryKey: ["admin"] }); setToast("Account deleted"); setDel(false); setSel(null); }} />
    </>
  );
}

function TagsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tags"], queryFn: api.tags });
  const [sel, setSel] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState("");
  const sorted = [...(q.data || [])].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      {q.isError && <Text color="secondary">Couldn't load tags.</Text>}
      <Rows empty="No tags yet.">{sorted.map((t, i) => (
        <motion.div key={t.id} className="admin-row static" {...rowAnim(i)}><span className="k">{t.name}</span>
          <button type="button" className="mini-danger" onClick={() => setSel(t)}>Delete</button></motion.div>
      ))}</Rows>
      {toast && <Text color="secondary" role="status">{toast}</Text>}
      <PasswordModal open={!!sel} onClose={() => setSel(null)} title="Delete Tag" message={`Permanently delete the tag "${sel?.name}"? It will be removed from every climb.`}
        expected={ADMIN_DELETE_PASSWORD} confirmLabel="DELETE" danger
        onConfirm={async (pw) => { await api.adminDeleteTag(sel!.id, pw); qc.invalidateQueries({ queryKey: ["tags"] }); setToast("Tag deleted"); }} />
    </>
  );
}

const NO_FILTERS = { date: "", area: "", color: "", grade: "" };
function ClimbsTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "routes"], queryFn: api.allRoutes, staleTime: 0, refetchOnMount: "always" });
  const [f, setF] = useState(NO_FILTERS);
  const [sel, setSel] = useState<Route | null>(null);
  const [toast, setToast] = useState("");
  const shown = (q.data || []).filter((r) => {
    if (f.date && (r.createdAt || "").slice(0, 10) !== f.date) return false;
    if (f.area && r.wallSection !== f.area) return false;
    if (f.color && r.holdColor !== f.color) return false;
    if (f.grade !== "" && `${disciplineOf(r)}:${r.officialGrade}` !== f.grade) return false; // the two scales overlap numerically
    return true;
  });
  const gradeOpts = DISCIPLINES.flatMap((d: string) => Array.from({ length: maxGradeFor(d) + 1 }, (_, g) => ({ value: `${d}:${g}`, label: `${(DISCIPLINE_LABELS as Record<string, string>)[d]} ${gradeScaleLabel(g, d)}` })));
  return (
    <>
      <div className="filters-bar admin-filters">
        <input type="date" aria-label="Date added" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Dropdown title="Area" none="Clear" placeholder="Area" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={ALL_SECTIONS.map((s) => ({ value: s.id, label: s.name }))} />
        <Dropdown title="Color" none="Clear" placeholder="Color" value={f.color} onChange={(v) => setF({ ...f, color: v })} options={HOLD_COLORS.map((c: string) => ({ value: c, label: c }))} />
        <Dropdown title="Grade" none="Clear" placeholder="Grade" value={f.grade} onChange={(v) => setF({ ...f, grade: v })} options={gradeOpts} />
        <button type="button" className="mini-ghost" onClick={() => setF(NO_FILTERS)}>Clear</button>
      </div>
      {q.isError && <Text color="secondary">Couldn't load climbs.</Text>}
      <Rows empty="No climbs match.">{shown.map((r, i) => (
        <motion.div key={r.id} className="admin-row static" {...rowAnim(i)}>
          <span className="k"><span className="hold-dot" style={{ background: (HOLD_COLOR_HEX as Record<string, string>)[r.holdColor] }} /> {r.holdColor} {formatGrade(r.officialGrade, disciplineOf(r))}{r.routeTitle ? ` “${r.routeTitle}”` : ""} · {sectionName(r.wallSection)}</span>
          <button type="button" className="mini-danger" onClick={() => setSel(r)}>Delete</button>
        </motion.div>
      ))}</Rows>
      {toast && <Text color="secondary" role="status">{toast}</Text>}
      <PasswordModal open={!!sel} onClose={() => setSel(null)} title="Delete Climb" message={`Permanently remove this ${sel?.holdColor} ${sel?.holdType} climb from the map?`}
        expected={ADMIN_DELETE_PASSWORD} confirmLabel="DELETE" danger
        onConfirm={async (pw) => { await api.deleteRoute(sel!.id, pw); qc.invalidateQueries({ queryKey: ["admin", "routes"] }); qc.invalidateQueries({ queryKey: ["routes"] }); setToast("Climb deleted"); }} />
    </>
  );
}

function FeedTab() {
  const q = useQuery({ queryKey: ["admin", "feed"], queryFn: () => api.adminFeed(ADMIN_PASSWORD), staleTime: 0, refetchOnMount: "always" });
  return (
    <>
      {q.isError && <Text color="secondary">Couldn't load the feed.</Text>}
      <Rows empty={q.isLoading ? "Loading…" : "No sends yet."}>{(q.data || []).map((x, i) => {
        const s = x.snapshot || {};
        const place = sectionName(s.wallSection);
        return (
          <motion.div key={x.id} className="admin-row static" {...rowAnim(i)}>
            <span className="k">{x.userName}</span>
            <span className="v">{`${s.holdColor} ${formatGrade(s.officialGrade, disciplineOf(s))}${place ? ` - ${place}` : ""}`}{x.flash ? " ⚡" : ""} · {formatDate(x.completedAt)}</span>
          </motion.div>
        );
      })}</Rows>
    </>
  );
}

function useLockedRedirect() {
  const unlocked = useAdmin();
  const nav = useNavigate();
  useEffect(() => { if (!unlocked) nav("/map", { replace: true }); }, [unlocked, nav]);
  return unlocked;
}

export function AdminPage() {
  const unlocked = useLockedRedirect();
  const [tab, setTab] = useState<Tab>("users");
  if (!unlocked) return null;
  return (
    <div className="page admin-page">
      <Heading level={2}>Admin</Heading>
      <Dashboard />
      <div className="admin-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {tab === id && <motion.span layoutId="admin-tab" className="admin-tab-bg" transition={{ type: "spring", duration: 0.35, bounce: 0.12 }} />}
            <span>{label}</span>
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.18, ease: EASE } }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
          {tab === "users" ? <UsersTab /> : tab === "tags" ? <TagsTab /> : tab === "climbs" ? <ClimbsTab /> : <FeedTab />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// Read-only view of any user's climbing log, reached from the Users tab.
export function AdminUserLog() {
  const { id = "" } = useParams();
  const unlocked = useLockedRedirect();
  const q = useQuery({ queryKey: ["user", id], queryFn: () => api.user(id) });
  if (!unlocked) return null;
  return <LogPage userId={id} title={`${q.data?.name ?? "User"}'s Climbing Log`} backTo="/admin" adminPassword={ADMIN_PASSWORD} />;
}
