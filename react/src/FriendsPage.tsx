import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { api, type FriendRequest, type Message, type User } from "./api";
import { useSession } from "./session";
import { Avatar } from "./ui";
import { reelRouteLabel } from "./look";
import { InfoRows, StatTiles } from "./ProfilePage";
import { LogPage } from "./LogPage";

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Shared query keys so the nav badge and the pages stay in step.
export const friendKeys = { convs: ["conversations"], incoming: ["friends", "incoming"], outgoing: ["friends", "outgoing"] };

function MessageBubble({ m, me }: { m: Message; me: string }) {
  return (
    <div className={`msg ${m.fromUserId === me ? "me" : "them"}`}>
      {m.reelId && (m.reel
        ? <Link className="msg-reel" to={`/reel/${m.reel.id}`}><span className="msg-reel-body"><b>{m.reel.uploader.name}'s video</b><span>{reelRouteLabel(m.reel)}</span></span><b>Watch ›</b></Link>
        : <div className="msg-reel">Video no longer available</div>)}
      {m.text && <div>{m.text}</div>}
      <div className="msg-time">{when(m.createdAt)}</div>
    </div>
  );
}

function Thread({ friend, onBack }: { friend: User; onBack: () => void }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // Fetching a thread marks it read; the list's unread dot is refreshed once it lands.
  const threadQ = useQuery({ queryKey: ["thread", friend.id], queryFn: () => api.thread(friend.id), refetchInterval: 4000, refetchIntervalInBackground: false });
  const msgs = threadQ.data || [];
  useEffect(() => { qc.invalidateQueries({ queryKey: friendKeys.convs }); }, [msgs.length, qc]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length, friend.id]);

  const send = useMutation({
    mutationFn: (t: string) => api.sendMessage(friend.id, { text: t }),
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: ["thread", friend.id] }); },
    onError: (e) => setErr((e as Error).message),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); setErr(""); if (text.trim()) send.mutate(text.trim()); };

  return (
    <>
      <div className="chat-head">
        <button type="button" className="chat-back" onClick={onBack} aria-label="Back to friends">‹</button>
        <Link className="chat-who" to={`/friends/${friend.id}`}><Avatar user={friend} size={32} /><span>{friend.name}</span></Link>
      </div>
      <div className="chat-thread" aria-live="polite">
        {!msgs.length && !threadQ.isLoading && <div className="chat-note">No messages yet. Say hi.</div>}
        {msgs.map((m) => <MessageBubble key={m.id} m={m} me={user.id} />)}
        <div ref={end} />
      </div>
      {err && <Text color="secondary" role="alert">{err}</Text>}
      <form className="chat-form" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Message…" aria-label="Message" autoComplete="off" />
        <Button type="submit" variant="primary" label="Send" isLoading={send.isPending} />
      </form>
    </>
  );
}

export function ChatPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState("");

  const convsQ = useQuery({ queryKey: friendKeys.convs, queryFn: api.conversations, refetchInterval: 10000 });
  const incomingQ = useQuery({ queryKey: friendKeys.incoming, queryFn: api.incoming, refetchInterval: 10000 });
  const outgoingQ = useQuery({ queryKey: friendKeys.outgoing, queryFn: api.outgoing });
  const q = query.trim();
  const searchQ = useQuery({ queryKey: ["user-search", q], queryFn: () => api.searchUsers(q), enabled: !!q });
  const convs = convsQ.data || [], incoming = incomingQ.data || [], outgoing = outgoingQ.data || [];
  const refresh = () => { qc.invalidateQueries({ queryKey: friendKeys.convs }); qc.invalidateQueries({ queryKey: friendKeys.incoming }); qc.invalidateQueries({ queryKey: friendKeys.outgoing }); qc.invalidateQueries({ queryKey: ["friends"] }); };
  const act = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); refresh(); } catch (e) { setErr((e as Error).message); } };

  const active = convs.find((c) => c.user.id === id);
  const open = (uid: string | null) => nav(uid ? `/friends/chat/${uid}` : "/friends", { replace: true });

  const searchRow = (u: User) => {
    const req = incoming.find((i) => i.user.id === u.id);
    return (
      <div className="chat-row static" key={u.id}>
        <Avatar user={u} size={32} /><div className="cr-body"><div className="cr-name">{u.name}</div></div>
        {convs.some((c) => c.user.id === u.id) ? <span className="chip static">Friends</span>
          : outgoing.some((o) => o.user.id === u.id) ? <span className="chip static">Pending</span>
          : req ? <Button size="sm" variant="primary" label="Accept" onClick={() => act(() => api.friendRespond(req.friendship.id, true))} />
          : <Button size="sm" variant="secondary" label="Add" onClick={() => act(() => api.friendRequest(u.id))} />}
      </div>
    );
  };

  const pendingRow = (r: FriendRequest, actions: ReactNode) => (
    <div className="chat-row static" key={r.friendship.id}><Avatar user={r.user} size={32} /><div className="cr-body"><div className="cr-name">{r.user.name}</div></div><HStack gap={1}>{actions}</HStack></div>
  );

  return (
    <div className={`chat-layout ${id ? "has-chat" : ""}`}>
      <aside className="chat-side">
        <div className="chat-side-head">
          <Heading level={3}>Friends</Heading>
          <Button size="sm" variant="secondary" label={incoming.length ? `Pending (${incoming.length})` : "Pending"} onClick={() => setPending(true)} />
        </div>
        <input type="search" placeholder="Find climbers by name or email…" aria-label="Find climbers" value={query} onChange={(e) => setQuery(e.target.value)} />
        {err && <Text color="secondary" role="alert">{err}</Text>}
        <div className="chat-list">
          {q && <>
            <div className="chat-section">Search results</div>
            {searchQ.data?.length ? searchQ.data.map(searchRow) : <div className="chat-note">{searchQ.isLoading ? "Searching…" : "No climbers found."}</div>}
            <div className="chat-section">Friends</div>
          </>}
          {convs.map((c) => {
            const prev = c.last ? `${c.last.fromMe ? "You: " : ""}${c.last.isReel ? "Shared a video" : c.last.text}` : "Say hi";
            return (
              <button type="button" key={c.user.id} className={`chat-row ${c.user.id === id ? "active" : ""}`} onClick={() => open(c.user.id)}>
                <Avatar user={c.user} size={32} />
                <div className="cr-body"><div className="cr-name">{c.user.name}</div><div className="cr-prev">{prev}</div></div>
                {c.unread > 0 && c.user.id !== id && <span className="badge-dot">{c.unread}</span>}
              </button>
            );
          })}
          {!convs.length && !convsQ.isLoading && <div className="chat-note">Search above to add your first climbing friend.</div>}
        </div>
      </aside>
      <section className="chat-main">
        {active ? <Thread key={active.user.id} friend={active.user} onBack={() => open(null)} />
          : <div className="chat-empty">{id && convsQ.isLoading ? "Loading…" : id ? "You can only message friends." : "Pick a friend to start chatting."}</div>}
      </section>

      <BottomSheet isOpen={pending} onOpenChange={setPending} label="Pending requests" padding={4}>
        <VStack gap={2}>
          <Heading level={4}>Pending</Heading>
          {incoming.length > 0 && <div className="chat-section">Wants to be your friend</div>}
          {incoming.map((r) => pendingRow(r, <>
            <Button size="sm" variant="primary" label="Accept" onClick={() => act(() => api.friendRespond(r.friendship.id, true))} />
            <Button size="sm" variant="secondary" label="Decline" onClick={() => act(() => api.friendRespond(r.friendship.id, false))} />
          </>))}
          {outgoing.length > 0 && <div className="chat-section">Requests you sent</div>}
          {outgoing.map((r) => pendingRow(r, <Button size="sm" variant="secondary" label="Cancel" onClick={() => act(() => api.friendRemove(r.user.id))} />))}
          {!incoming.length && !outgoing.length && <div className="chat-note">No pending requests.</div>}
        </VStack>
      </BottomSheet>
    </div>
  );
}

// A climber's profile: full when you're friends or they're public, otherwise just the name and an Add button.
export function FriendProfile() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const userQ = useQuery({ queryKey: ["user", id], queryFn: () => api.user(id) });
  const friendsQ = useQuery({ queryKey: ["friends"], queryFn: api.friends });
  const incomingQ = useQuery({ queryKey: friendKeys.incoming, queryFn: api.incoming });
  const outgoingQ = useQuery({ queryKey: friendKeys.outgoing, queryFn: api.outgoing });
  const [err, setErr] = useState("");

  const u = userQ.data;
  const rel = friendsQ.data?.some((f) => f.id === id) ? "accepted"
    : outgoingQ.data?.some((o) => o.user.id === id) ? "outgoing"
    : incomingQ.data?.some((i) => i.user.id === id) ? "incoming" : "none";
  const full = !!u && (rel === "accepted" || !!u.privacy?.profilePublic);
  const statsQ = useQuery({ queryKey: ["stats", id], queryFn: () => api.stats(id), enabled: full });

  const refresh = () => { for (const k of [friendKeys.convs, friendKeys.incoming, friendKeys.outgoing, ["friends"]]) qc.invalidateQueries({ queryKey: k }); };
  const run = async (fn: () => Promise<unknown>, after?: () => void) => { setErr(""); try { await fn(); refresh(); after?.(); } catch (e) { setErr((e as Error).message); } };

  if (userQ.isError) return <div className="page"><Link to="/friends" className="back-link">‹ Back to Friends</Link><Text color="secondary">Climber not found.</Text></div>;
  if (!u) return <div className="page"><Text color="secondary">Loading…</Text></div>;

  const incomingReq = incomingQ.data?.find((i) => i.user.id === id);
  return (
    <div className="page">
      <VStack gap={3}>
        <Link to="/friends" className="back-link">‹ Back to Friends</Link>
        <section className="panel">
          <HStack gap={3} align="center">
            <Avatar user={u} size={64} />
            <div><Heading level={3}>{u.name}</Heading><Text color="secondary">{full ? u.hometown || "Hometown not set" : "Profile is private"}</Text></div>
          </HStack>
          <div style={{ marginTop: 10 }}>
            {rel === "none" && <Button variant="primary" size="sm" label="Add Friend" onClick={() => run(() => api.friendRequest(id))} />}
            {rel === "outgoing" && <span className="chip static">Request Pending</span>}
            {rel === "incoming" && incomingReq && <Button variant="primary" size="sm" label="Accept Request" onClick={() => run(() => api.friendRespond(incomingReq.friendship.id, true))} />}
            {rel === "accepted" && <HStack gap={2}>
              <Button variant="primary" size="sm" label="Message" onClick={() => nav(`/friends/chat/${id}`)} />
              <Button variant="secondary" size="sm" label="Remove Friend" onClick={() => run(() => api.friendRemove(id), () => nav("/friends"))} />
            </HStack>}
          </div>
          {err && <Text color="secondary" role="alert">{err}</Text>}
        </section>

        {!full ? <section className="panel"><Text color="secondary">{u.name} has set their profile to private.</Text></section> : (
          <>
            <section className="panel"><InfoRows user={u} /></section>
            <section className="panel">
              <VStack gap={2}>
                {statsQ.data ? <StatTiles stats={statsQ.data} /> : <Text color="secondary">{statsQ.isError ? "Couldn't load stats." : "Loading…"}</Text>}
                {rel === "accepted" && u.privacy?.logPublic
                  ? <Link to={`/friends/${id}/log`}><Button variant="primary" label="View Climbing Log" /></Link>
                  : <Text color="secondary">{rel === "accepted" ? "This climber's log is private." : "Add as a friend to see their climbing log."}</Text>}
              </VStack>
            </section>
          </>
        )}
      </VStack>
    </div>
  );
}

// A friend's log: only when you're friends and they share it (the server enforces the same rule).
export function FriendLog() {
  const { id = "" } = useParams();
  const userQ = useQuery({ queryKey: ["user", id], queryFn: () => api.user(id) });
  const friendsQ = useQuery({ queryKey: ["friends"], queryFn: api.friends });
  if (userQ.isLoading || friendsQ.isLoading) return <div className="page"><Text color="secondary">Loading…</Text></div>;
  const u = userQ.data;
  if (!u || !friendsQ.data?.some((f) => f.id === id) || !u.privacy?.logPublic) {
    return <div className="page"><Link to="/friends" className="back-link">‹ Back to Friends</Link><Text color="secondary">This climbing log isn't available to view.</Text></div>;
  }
  return <LogPage userId={id} title={`${u.name}'s Climbing Log`} backTo={`/friends/${id}`} />;
}
