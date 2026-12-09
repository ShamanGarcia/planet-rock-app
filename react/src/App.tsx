import { useEffect, useState, type FormEvent } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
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
import { ClipsPage } from "./ClipsPage";
import { ChatPage, FriendLog, FriendProfile, friendKeys } from "./FriendsPage";

import { SessionCtx, type SessionValue } from "./session";

function AuthPage({ onAuthed }: { onAuthed: (s: Session) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onAuthed(mode === "login" ? await api.login(email, password) : await api.signup(name, email, password));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-wrap">
      <form onSubmit={submit} className="auth-card">
        <VStack gap={4}>
          <Heading level={1}>MATCHBOOK</Heading>
          <Text color="secondary">Beta · React preview. Same accounts and data as thematchbook.org.</Text>
          {error && <Banner status="error" title={error} collapsible={false} />}
          {mode === "signup" && <TextInput label="Name" value={name} onChange={setName} isRequired />}
          <TextInput label="Email" type="email" value={email} onChange={setEmail} isRequired autoComplete="email" />
          <TextInput label="Password" type="password" value={password} onChange={setPassword} isRequired autoComplete={mode === "login" ? "current-password" : "new-password"} />
          <Button type="submit" variant="primary" label={mode === "login" ? "Log In" : "Create Account"} isLoading={busy} />
          <Button variant="ghost" label={mode === "login" ? "No account? Sign up" : "Have an account? Log in"} onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }} />
        </VStack>
      </form>
    </main>
  );
}

// Bottom tabs. Clips and Friends can be hidden from Profile; Friends shows unread messages + pending requests.
function BottomNav({ hidden }: { hidden: string[] }) {
  const showFriends = !hidden.includes("friends");
  const convs = useQuery({ queryKey: friendKeys.convs, queryFn: api.conversations, enabled: showFriends, refetchInterval: 15000 });
  const incoming = useQuery({ queryKey: friendKeys.incoming, queryFn: api.incoming, enabled: showFriends, refetchInterval: 15000 });
  const badge = (convs.data?.reduce((n, c) => n + c.unread, 0) || 0) + (incoming.data?.length || 0);
  return (
    <nav className="bottom-nav" aria-label="Main">
      <NavLink to="/map">Map</NavLink>
      <NavLink to="/log">Log</NavLink>
      {!hidden.includes("reel") && <NavLink to="/reel">Clips</NavLink>}
      {showFriends && <NavLink to="/friends">Friends{badge > 0 && <span className="badge-dot">{badge}</span>}</NavLink>}
      <NavLink to="/profile">Profile</NavLink>
    </nav>
  );
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = still booting

  useEffect(() => { api.boot().then(setSession); }, []);

  if (session === undefined) return <main className="auth-wrap"><Spinner size="lg" /></main>;
  if (!session) return <AuthPage onAuthed={setSession} />;

  const ctx: SessionValue = {
    ...session,
    logout: async () => { await api.logout(); setSession(null); },
    setUser: (user: User) => setSession((s) => (s ? { ...s, user } : s)),
  };
  return (
    <SessionCtx.Provider value={ctx}>
      <div className="shell">
        <header className="topbar">
          <strong>MATCHBOOK</strong>
          <span className="beta-tag">beta</span>
          <span className="spacer" />
          <Button size="sm" variant="ghost" label="Log out" onClick={ctx.logout} />
        </header>
        <div className="content">
          <Routes>
            <Route path="/map/:routeId?" element={<MapPage />} />
            <Route path="/log" element={<LogPage />} />
            <Route path="/stats" element={<Navigate to="/log" replace />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/reel/:mediaId?" element={<ClipsPage />} />
            <Route path="/friends" element={<ChatPage />} />
            <Route path="/friends/chat/:id" element={<ChatPage />} />
            <Route path="/friends/:id" element={<FriendProfile />} />
            <Route path="/friends/:id/log" element={<FriendLog />} />
            <Route path="*" element={<Navigate to="/map" replace />} />
          </Routes>
        </div>
        <BottomNav hidden={session.user.hiddenTabs || []} />
      </div>
    </SessionCtx.Provider>
  );
}
