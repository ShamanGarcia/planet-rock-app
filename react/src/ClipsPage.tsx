import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { ChatBubble, Heart, MapPin, ShareIos, Trash } from "iconoir-react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { HOLD_COLOR_HEX, findWallSectionAt } from "@legacy/data/constants.js";
import { api, mediaUrl, type ReelItem } from "./api";
import { useSession } from "./session";
import { Avatar } from "./ui";
import { reelRouteLabel } from "./look";
import { RouteDetail } from "./RouteDetail";

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function CommentsSheet({ item, onClose, onCount }: { item: ReelItem | null; onClose: () => void; onCount: (n: number) => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const q = useQuery({ queryKey: ["reel-comments", item?.id], queryFn: () => api.reelComments(item!.id), enabled: !!item });
  useEffect(() => { if (q.data) onCount(q.data.length); }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  async function post(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || !item) return;
    setErr("");
    try { await api.reelComment(item.id, t); setText(""); q.refetch(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <BottomSheet isOpen={!!item} onOpenChange={(o) => { if (!o) onClose(); }} label="Comments" padding={4}>
      <VStack gap={2}>
        <Heading level={4}>Comments</Heading>
        {q.isLoading && <Text color="secondary">Loading…</Text>}
        {q.data && !q.data.length && <Text color="secondary">No comments yet. Be the first.</Text>}
        {q.data?.map((c) => (
          <div className="cm-row" key={c.id}>
            <div><b>{c.user.name}</b> <span className="cm-time">{when(c.createdAt)}</span><div>{c.text}</div></div>
            {c.mine && <button type="button" className="row-del" onClick={async () => { try { await api.reelCommentDelete(item!.id, c.id); q.refetch(); } catch (x) { setErr((x as Error).message); } }}>Delete</button>}
          </div>
        ))}
        {err && <Text color="secondary" role="alert">{err}</Text>}
        <form className="cm-form" onSubmit={post}>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Add a comment…" aria-label="Add a comment" autoComplete="off" />
          <Button type="submit" variant="primary" label="Post" />
        </form>
      </VStack>
    </BottomSheet>
  );
}

function ShareSheet({ item, onClose }: { item: ReelItem | null; onClose: () => void }) {
  const friendsQ = useQuery({ queryKey: ["friends"], queryFn: api.friends, enabled: !!item });
  const [sent, setSent] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const link = item ? `${location.origin}/reel/${item.id}` : "";
  async function copy() {
    if (!item) return;
    if (navigator.share) { try { await navigator.share({ title: "MATCHBOOK", text: `${item.uploader.name} · ${reelRouteLabel(item)}`, url: link }); } catch { /* dismissed */ } return; }
    try { await navigator.clipboard.writeText(link); setErr("Link copied"); } catch { window.prompt("Copy this link", link); }
  }
  return (
    <BottomSheet isOpen={!!item} onOpenChange={(o) => { if (!o) onClose(); }} label="Share" padding={4}>
      <VStack gap={2}>
        <Heading level={4}>Share</Heading>
        <Button variant="primary" label="Share link" onClick={copy} />
        {err && <Text color="secondary" role="status">{err}</Text>}
        <div className="chat-section">Send to a friend</div>
        {friendsQ.data && !friendsQ.data.length && <Text color="secondary">Add friends in the Friends tab to send them videos.</Text>}
        {friendsQ.data?.map((f) => (
          <div className="cm-row" key={f.id}>
            <b>{f.name}</b>
            <Button size="sm" variant="secondary" label={sent.includes(f.id) ? "Sent" : "Send"} isDisabled={sent.includes(f.id)}
              onClick={async () => { try { await api.sendMessage(f.id, { reelId: item!.id }); setSent([...sent, f.id]); } catch (x) { setErr((x as Error).message); } }} />
          </div>
        ))}
      </VStack>
    </BottomSheet>
  );
}

interface ClipProps {
  item: ReelItem; index: number; muted: boolean; mine: boolean;
  onActive: (i: number) => void; onMap: (r: ReelItem["route"]) => void;
  onComments: (it: ReelItem) => void; onShare: (it: ReelItem) => void; onDelete: (it: ReelItem) => void;
  commentCount?: number;
}

function Clip({ item, index, muted, mine, onActive, onMap, onComments, onShare, onDelete, commentCount }: ClipProps) {
  const el = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [liked, setLiked] = useState(item.liked);
  const [likes, setLikes] = useState(item.likeCount);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);

  // Play whichever clip fills the screen; pause the others.
  useEffect(() => {
    const v = video.current!;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setPaused(false); onActive(index); v.play().catch(() => {}); } else v.pause();
    }, { threshold: 0.6 });
    io.observe(el.current!);
    return () => { io.disconnect(); v.pause(); };
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

  async function like() {
    const before = [liked, likes] as const;
    setLiked(!liked); setLikes(likes + (liked ? -1 : 1)); // optimistic
    try { const r = await api.reelLike(item.id); setLiked(r.liked); setLikes(r.likeCount); }
    catch { setLiked(before[0]); setLikes(before[1]); }
  }
  const toggle = () => { const v = video.current!; if (v.paused) { v.play().catch(() => {}); setPaused(false); } else { v.pause(); setPaused(true); } };

  return (
    <section className="reel-item" ref={el}>
      <video ref={video} className="reel-video" src={mediaUrl(item.url)} poster={item.posterUrl ? mediaUrl(item.posterUrl) : undefined}
        playsInline loop muted={muted} preload="none" onClick={toggle} onError={() => setFailed(true)} />
      {paused && <div className="reel-paused" aria-hidden="true">Paused</div>}
      {failed && <div className="reel-paused">Couldn't play this video.</div>}
      <div className="reel-caption">
        <div className="reel-who"><Avatar user={item.uploader} size={28} /><span>{item.uploader.name}</span></div>
        <div className="reel-route"><span className="reel-dot" style={{ background: (HOLD_COLOR_HEX as Record<string, string>)[item.route.holdColor] || "#888" }} />{reelRouteLabel(item)}</div>
      </div>
      <div className="reel-rail">
        <button type="button" className="reel-act" onClick={() => onMap(item.route)} aria-label="Show this route on the map"><MapPin width={22} height={22} />Map</button>
        <button type="button" className={`reel-act ${liked ? "on" : ""}`} onClick={like} aria-pressed={liked} aria-label="Like"><Heart width={22} height={22} fill={liked ? "currentColor" : "none"} />{likes}</button>
        <button type="button" className="reel-act" onClick={() => onComments(item)} aria-label="Comments"><ChatBubble width={22} height={22} />{commentCount ?? item.commentCount}</button>
        <button type="button" className="reel-act" onClick={() => onShare(item)} aria-label="Share"><ShareIos width={22} height={22} />Share</button>
        {mine && <button type="button" className="reel-act" onClick={() => onDelete(item)} aria-label="Delete this clip"><Trash width={22} height={22} />Delete</button>}
      </div>
    </section>
  );
}

export function ClipsPage() {
  const { mediaId } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { user, gymId } = useSession();
  const [sort, setSort] = useState<"recent" | "popular">("recent");
  const [muted, setMuted] = useState(true); // autoplay needs muted; the viewer can turn sound on
  const [comments, setComments] = useState<ReelItem | null>(null);
  const [share, setShare] = useState<ReelItem | null>(null);
  const [del, setDel] = useState<ReelItem | null>(null);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [msg, setMsg] = useState("");

  const feedQ = useInfiniteQuery({
    queryKey: ["reel", gymId, sort], initialPageParam: 0,
    queryFn: ({ pageParam }) => api.reel(gymId, sort, pageParam),
    getNextPageParam: (p) => p.next,
  });
  const linked = useQuery({ queryKey: ["reel-item", mediaId], queryFn: () => api.reelItem(mediaId!), enabled: !!mediaId, retry: false });

  const items = useMemo(() => {
    const pics = Object.assign({}, ...(feedQ.data?.pages.map((p) => p.pics || {}) || []));
    const list = (feedQ.data?.pages.flatMap((p) => p.items) || []).map((i) => ({ ...i, uploader: { ...i.uploader, profilePicture: pics[i.uploader.id] } }));
    const first = linked.data && !list.some((i) => i.id === linked.data!.id) ? [linked.data] : [];
    return [...first, ...list].filter((i) => !gone.includes(i.id));
  }, [feedQ.data, linked.data, gone]);

  const onActive = (i: number) => { if (i >= items.length - 3 && feedQ.hasNextPage && !feedQ.isFetchingNextPage) feedQ.fetchNextPage(); };
  // On the map (active, this gym, inside a wall) jump there; otherwise show the route sheet right here.
  const onMap = (r: ReelItem["route"]) => {
    if (r.active && r.gymId === gymId && r.mapX != null && r.mapY != null && findWallSectionAt(r.mapX, r.mapY, r.discipline)) nav(`/map/${r.id}`);
    else setRouteId(r.id);
  };
  async function remove(it: ReelItem) {
    try { await api.deleteMedia(it.id); setGone([...gone, it.id]); setDel(null); qc.invalidateQueries({ queryKey: ["reel"] }); }
    catch (e) { setMsg((e as Error).message); setDel(null); }
  }

  return (
    <div className="reel-page">
      <div className="reel-bar">
        <div className="seg" role="tablist" aria-label="Sort clips">
          {(["recent", "popular"] as const).map((s) => <button key={s} type="button" role="tab" aria-selected={s === sort} className={s === sort ? "active" : ""} onClick={() => setSort(s)}>{s === "recent" ? "Recent" : "Popular"}</button>)}
        </div>
        <button type="button" className="chip" onClick={() => setMuted(!muted)}>{muted ? "Sound off" : "Sound on"}</button>
      </div>
      {msg && <Text color="secondary" role="status">{msg}</Text>}
      <div className="reel-feed" key={sort}>
        {items.map((it, i) => (
          <Clip key={it.id} item={it} index={i} muted={muted} mine={it.uploader.id === user.id} commentCount={counts[it.id]}
            onActive={onActive} onMap={onMap} onShare={setShare} onDelete={setDel} onComments={setComments} />
        ))}
        {!items.length && !feedQ.isLoading && (
          <div className="reel-empty"><b>No videos yet</b><span>Log a send with a video, or add one to a route's gallery as Public, and it shows up here.</span></div>
        )}
        {feedQ.isLoading && <div className="reel-empty">Loading…</div>}
      </div>

      <CommentsSheet item={comments} onClose={() => setComments(null)} onCount={(n) => comments && setCounts((c) => ({ ...c, [comments.id]: n }))} />
      <ShareSheet item={share} onClose={() => setShare(null)} />
      <RouteDetail routeId={routeId} onClose={() => setRouteId(null)} onChanged={() => {}} />
      <BottomSheet isOpen={!!del} onOpenChange={(o) => { if (!o) setDel(null); }} label="Delete clip" padding={4}>
        {del && (
          <VStack gap={2}>
            <Heading level={4}>Delete this clip?</Heading>
            <Text color="secondary">Its likes and comments are deleted too. This can't be undone.</Text>
            <Button variant="primary" label="Delete" onClick={() => remove(del)} />
            <Button variant="ghost" label="Cancel" onClick={() => setDel(null)} />
          </VStack>
        )}
      </BottomSheet>
    </div>
  );
}
