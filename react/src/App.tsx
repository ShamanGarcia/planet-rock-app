import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Banner } from "@astryxdesign/core/Banner";
import { useQuery } from "@tanstack/react-query";
import { api, type Session, type User } from "./api";
import { MapPage } from "./MapPage";
import { LogPage } from "./LogPage";
import { ProfilePage } from "./ProfilePage";
import { Px } from "./Px";
import { Avatar, Dropdown } from "./ui";
import { GymStatsPage } from "./GymStatsPage";
import { AdminPage, AdminUserLog } from "./AdminPage";
import { useAdmin } from "./admin";
import { AnimatePresence, motion } from "motion/react";
import { useSession } from "./session";
import { SendCounterProvider } from "./SendCounter";
import { ClipsPage } from "./ClipsPage";
import { ChatPage, FriendLog, FriendProfile, friendKeys } from "./FriendsPage";

import { SessionCtx, type SessionValue } from "./session";

type AuthMode = "login" | "signup" | "reset-request" | "reset-confirm";

function AuthPage({ onAuthed }: { onAuthed: (s: Session) => void }) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const go = (m: AuthMode) => { setMode(m); setError(""); setNote(""); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") onAuthed(await api.login(email, password));
      else if (mode === "signup") onAuthed(await api.signup(name, email, password));
      else if (mode === "reset-request") { await api.resetRequest(email); setPassword(""); setCode(""); go("reset-confirm"); }
      else { await api.resetConfirm(email, code, password); go("login"); setPassword(""); setNote("Password reset. Log in with your new password."); }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = { login: "Log In", signup: "Create Account", "reset-request": "Send Reset Code", "reset-confirm": "Reset Password" }[mode];
  return (
    <main className="auth-wrap">
      <form onSubmit={submit} className="auth-card">
        <VStack gap={4}>
          <Heading level={1}>MATCHBOOK</Heading>
          <Text color="secondary">Beta · React preview. Same accounts and data as thematchbook.org.</Text>
          {note && <Banner status="success" title={note} collapsible={false} />}
          {error && <Banner status="error" title={error} collapsible={false} />}
          {mode === "signup" && <TextInput label="Name" value={name} onChange={setName} isRequired />}
          <TextInput label="Email" type="email" value={email} onChange={setEmail} isRequired autoComplete="email" />
          {mode === "reset-confirm" && (
            <>
              <Text color="secondary">A reset code would normally be emailed to {email}. For this prototype, use code 000000.</Text>
              <TextInput label="Reset code" value={code} onChange={setCode} isRequired />
            </>
          )}
          {mode !== "reset-request" && (
            <TextInput label={mode === "reset-confirm" ? "New password" : "Password"} type="password" value={password} onChange={setPassword} isRequired autoComplete={mode === "login" ? "current-password" : "new-password"} />
          )}
          <Button type="submit" variant="primary" label={title} isLoading={busy} />
          {mode === "login" && <Button variant="ghost" label="Forgot password?" onClick={() => go("reset-request")} />}
          {mode === "login" || mode === "signup"
            ? <Button variant="ghost" label={mode === "login" ? "No account? Sign up" : "Have an account? Log in"} onClick={() => go(mode === "login" ? "signup" : "login")} />
            : <Button variant="ghost" label="Back to log in" onClick={() => go("login")} />}
        </VStack>
      </form>
    </main>
  );
}

// Left rail. Clips and Friends can be hidden from Profile; Friends shows unread messages + pending requests.
function SideNav({ hidden }: { hidden: string[] }) {
  const admin = useAdmin();
  const showFriends = !hidden.includes("friends");
  const convs = useQuery({ queryKey: friendKeys.convs, queryFn: api.conversations, enabled: showFriends, refetchInterval: 15000 });
  const incoming = useQuery({ queryKey: friendKeys.incoming, queryFn: api.incoming, enabled: showFriends, refetchInterval: 15000 });
  const badge = (convs.data?.reduce((n, c) => n + c.unread, 0) || 0) + (incoming.data?.length || 0);
  const item = (to: string, label: string, icon: ReactNode, count = 0) => (
    <NavLink to={to} aria-label={label} title={label}>
      {({ isActive }) => <>
        {isActive && <motion.span layoutId="nav-marker" className="nav-marker" transition={{ type: "spring", duration: 0.4, bounce: 0.15 }} />}
        {icon}<span className="rail-label">{label}</span>{count > 0 && <span className="badge-dot">{count}</span>}
      </>}
    </NavLink>
  );
  return (
    <nav className="side-nav" aria-label="Main">
      {item("/map", "Map", <Px name="navMap" size={32} />)}
      {item("/log", "Log", <Px name="navLog" size={32} />)}
      {!hidden.includes("reel") && item("/reel", "Clips", <Px name="navClips" size={32} />)}
      {showFriends && item("/friends", "Friends", <Px name="navFriends" size={32} />, badge)}
      {item("/profile", "Profile", <Px name="navProfile" size={32} />)}
      {admin && item("/admin", "Admin", <Px name="navAdmin" size={32} />)}
    </nav>
  );
}

// Switches the gym everything else is scoped to (routes are keyed by gymId, so they refetch by themselves).
function GymPicker() {
  const { gymId, setGym } = useSession();
  const gyms = useQuery({ queryKey: ["gyms"], queryFn: api.gyms });
  if (!gyms.data || gyms.data.length < 1) return null;
  return (
    <Dropdown className="gym-select" title="Gym" value={gymId} options={gyms.data.map((g) => ({ value: g.id, label: g.name }))} onChange={setGym} />
  );
}

// Moving between the main tabs slides the old page out and the new one in, toward the side the tab sits on (nothing plays on first load).
const TABS = ["map", "gym-stats", "log", "reel", "friends", "profile", "admin"];
const PAGE = {
  enter: (d: number) => ({ opacity: 0, x: d * 28 }),
  show: { opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.32, 0.72, 0, 1] as const } },
  leave: (d: number) => ({ opacity: 0, x: d * -28, transition: { duration: 0.15, ease: [0.32, 0.72, 0, 1] as const } }),
};
function AnimatedRoutes() {
  const location = useLocation();
  const tab = location.pathname.split("/")[1] || "map"; // sub-pages (a friend's profile, a route id) stay in their tab: no transition
  const last = useRef({ tab, dir: 1 });
  if (last.current.tab !== tab) last.current = { tab, dir: Math.sign(TABS.indexOf(tab) - TABS.indexOf(last.current.tab)) || 1 };
  return (
    <AnimatePresence initial={false} custom={last.current.dir}>
      <motion.div key={tab} className="route-wrap" custom={last.current.dir} variants={PAGE} initial="enter" animate="show" exit="leave">
        <Routes location={location}>
          <Route path="/map/:routeId?" element={<MapPage />} />
          <Route path="/gym-stats" element={<GymStatsPage />} />
          <Route path="/log" element={<LogPage />} />
          <Route path="/stats" element={<Navigate to="/log" replace />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/users/:id/log" element={<AdminUserLog />} />
          <Route path="/reel/:mediaId?" element={<ClipsPage />} />
          <Route path="/friends" element={<ChatPage />} />
          <Route path="/friends/chat/:id" element={<ChatPage />} />
          <Route path="/friends/:id" element={<FriendProfile />} />
          <Route path="/friends/:id/log" element={<FriendLog />} />
          <Route path="*" element={<Navigate to="/map" replace />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = still booting

  useEffect(() => { api.boot().then(setSession); }, []);
  const admin = useAdmin();
  const accent = session?.user.accentColor || "#BF2C37";
  useEffect(() => { document.documentElement.style.setProperty("--accent", accent); }, [accent]); // dialogs and popovers live outside .shell

  if (session === undefined) return <main className="auth-wrap"><Spinner size="lg" /></main>;
  if (!session) return <AuthPage onAuthed={setSession} />;

  const ctx: SessionValue = {
    ...session,
    logout: async () => { await api.logout(); setSession(null); },
    setGym: async (id: string) => { await api.setGym(id); setSession((s) => (s ? { ...s, gymId: id } : s)); },
    setUser: (user: User) => setSession((s) => (s ? { ...s, user } : s)),
  };
  return (
    <SessionCtx.Provider value={ctx}>
      <SendCounterProvider>
      <div className="shell" style={{ ["--accent" as string]: session.user.accentColor || "#BF2C37" }}>
        <SideNav hidden={session.user.hiddenTabs || []} />
        <div className="main-col">
        <header className="topbar">
          <strong>{admin ? "MATCHBOOK - ADMIN" : "MATCHBOOK"}</strong>
          <span className="beta-tag">beta</span>
          <GymPicker />
          <span className="spacer" />
          <NavLink to="/profile" className="topbar-avatar" aria-label="Profile"><Avatar user={session.user} size={32} /></NavLink>
        </header>
        <div className="content">
          <AnimatedRoutes />
        </div>
        </div>
      </div>
      </SendCounterProvider>
    </SessionCtx.Provider>
  );
}
