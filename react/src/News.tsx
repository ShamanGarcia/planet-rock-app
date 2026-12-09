import { useState } from "react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

// What's new in the app, newest first (text only; the legacy site also shows screenshots). Add an item to announce a change.
// "Mark read" choices live in localStorage under the user's id, per device, same key as the legacy site.
interface Item { id: string; title: string; text: string; steps?: string[] }
const NEWS: Item[] = [
  { id: "projects", title: "Pick Your Projects!", text: "Open a route's details and tap the star at the top to mark it as a project. Projects get a glowing yellow ring on the map, in the route preview, in the route details and in your climbing log." },
  { id: "route-preview", title: "A Simpler Route View!", text: "Tap a route on the map and a small card pops up above it with its grade, hold type and a Log Send button. Use the arrows on either side to move between routes. Tap the grade button on the card to open the full route details." },
  { id: "suggestions", title: "Send Me Suggestions!", text: "Got an idea or found something off? Go to Profile, scroll to Settings and tap Send a Suggestion." },
  { id: "rope-walls", title: "New Rope Map!", text: "Every rope wall now has its own name: tap one to zoom in, just like the boulder walls. The Cave is bouldering, tap it to see and log its problems." },
  {
    id: "home-screen-icon", title: "Add MATCHBOOK to Your Home Screen!", text: "To put it on your iPhone:",
    steps: ["Open thematchbook.org in Safari.", "Tap the Share button (the square with an arrow) at the bottom of the screen.", "Scroll down and tap Add to Home Screen, then tap Add."],
  },
  { id: "clips-nav", title: "Clips are here!", text: "Upload your videos when logging a send, or from a route's details. Rather not see Clips? Turn it off under Navigation Bar in Profile settings to remove it from your nav bar." },
];

const key = (userId: string) => `pr_news_read_${userId}`;
const readIds = (userId: string): string[] => { try { return JSON.parse(localStorage.getItem(key(userId)) || "[]"); } catch { return []; } };
export const unreadNews = (userId: string) => NEWS.filter((n) => !readIds(userId).includes(n.id)).length;

export function NewsSheet({ userId, isOpen, onClose, onChange }: { userId: string; isOpen: boolean; onClose: () => void; onChange: () => void }) {
  const [tab, setTab] = useState<"updates" | "past">("updates");
  const [, bump] = useState(0);
  const read = readIds(userId);
  const updates = NEWS.filter((n) => !read.includes(n.id)), past = NEWS.filter((n) => read.includes(n.id));
  const list = tab === "updates" ? updates : past;
  const markRead = (id: string) => {
    try { localStorage.setItem(key(userId), JSON.stringify([...new Set([...read, id])])); } catch { /* storage blocked: it stays unread */ }
    bump((n) => n + 1); onChange();
  };
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(o) => { if (!o) onClose(); }} label="News" padding={4}>
      <VStack gap={2}>
        <Heading level={3}>News</Heading>
        <div className="seg" role="tablist" aria-label="News">
          <button type="button" role="tab" aria-selected={tab === "updates"} className={tab === "updates" ? "active" : ""} onClick={() => setTab("updates")}>Updates{updates.length ? ` (${updates.length})` : ""}</button>
          <button type="button" role="tab" aria-selected={tab === "past"} className={tab === "past" ? "active" : ""} onClick={() => setTab("past")}>Past News</button>
        </div>
        {!list.length && <Text color="secondary">{tab === "updates" ? "You're all caught up!" : "Nothing here yet."}</Text>}
        {list.map((n) => (
          <article className="news-item" key={n.id}>
            <h3>{n.title}</h3>
            <p>{n.text}</p>
            {n.steps && <ol>{n.steps.map((t) => <li key={t}>{t}</li>)}</ol>}
            {tab === "updates" && <Button size="sm" variant="secondary" label="Mark read" onClick={() => markRead(n.id)} />}
          </article>
        ))}
      </VStack>
    </BottomSheet>
  );
}
