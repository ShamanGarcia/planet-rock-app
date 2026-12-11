// Typed client for the existing Matchbook backend (backend/server.py). Same endpoints, same Bearer token
// key as the legacy site; the only difference is VITE_API_BASE, so the beta site can call thematchbook.org.

import { compressImageFile } from "@legacy/utils.js";

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";
const TOKEN_KEY = "planetRockToken";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

// Uploaded media comes back as "/uploads/..."; on beta it has to point at the API origin.
export const mediaUrl = (u: string) => (u.startsWith("/") ? BASE + u : u);

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error("Can't reach the Matchbook server.");
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data as T;
}

export interface User {
  id: string; name: string; email?: string; accentColor?: string; profilePicture?: string | null;
  age?: number | null; hometown?: string | null; climbingStartDate?: string | null; climbingShoe?: string | null;
  favoriteHoldType?: string | null; selfReportedHighestGrade?: number | null;
  privacy?: { profilePublic?: boolean; logPublic?: boolean }; hiddenTabs?: string[]; projectIds?: string[];
  [k: string]: unknown;
}
export interface Conversation {
  user: User; unread: number;
  last: { text: string; isReel: boolean; fromMe: boolean; createdAt: string } | null;
}
export interface FriendRequest { friendship: { id: string }; user: User }
export interface ReelItem {
  id: string; routeId: string; url: string; posterUrl?: string; createdAt: string;
  uploader: { id: string; name: string; accentColor?: string; profilePicture?: string };
  route: {
    id: string; gymId: string; active: boolean; mapX: number | null; mapY: number | null;
    discipline: "boulder" | "rope"; officialGrade: number | null; holdColor: string; wallSection: string | null; routeTitle: string;
  };
  likeCount: number; liked: boolean; commentCount: number;
}
export interface Message { id: string; fromUserId: string; toUserId: string; text: string; createdAt: string; reelId?: string; reel: ReelItem | null }
export interface ReelComment { id: string; text: string; createdAt: string; user: { id: string; name: string }; mine: boolean }
export interface Session { user: User; gymId: string }
export interface Gym { id: string; name: string; resets?: Record<string, string>; [k: string]: unknown }
export interface Tag { id: string; name: string }
export interface Sender { id: string; name: string; accentColor?: string }
export interface Media { id: string; type: "photo" | "video"; url: string; posterUrl?: string; uploadedByName?: string }
export interface Route {
  id: string; gymId: string; discipline?: "boulder" | "rope"; wallSection: string | null; setterInitials?: string;
  mapX: number; mapY: number; holdColor: string; holdType: string; holdTypes?: string[];
  officialGrade: number | null; communityGrade: number | null; finishes: number; mediaCount: number;
  tags: string[]; climbTypes?: string[]; routeTitle?: string; active: boolean; createdAt?: string;
}
export interface LogEntry {
  id: string; routeId: string; flash?: boolean; project?: boolean; completedAt: string;
  route: Route | null; snapshot?: Partial<Route> | null; estimatedGrade: number | null; topTags: { name: string }[];
}
export interface AdminUser { id: string; name: string; email: string; createdAt: string }
export interface AdminStats { totalUsers: number; usersThisWeek: number; totalSends: number; sendsThisWeek: number; signupDates: string[] }
export interface AdminFeedItem { id: string; userName: string; completedAt: string; flash: boolean; snapshot: Partial<Route> }
export interface DisciplineStats {
  totalClimbs: number; highestGrade: number | null; gradeDistribution: number[]; estGradeDistribution: number[];
  areaDistribution: Record<string, number>; styleDistribution: { name: string; count: number }[];
  favoriteHoldTypeCalculated: string | null; favoriteStyleCalculated: string | null;
}
export interface UserStats extends DisciplineStats { rope: DisciplineStats }
export interface RouteDetail {
  route: Route; communityGrade: number | null; finishes: number; mySends: number; myEstimate: number | null;
  senders: Sender[]; tagDetails: { tagId: string; name: string }[]; gradeDistribution: number[];
}

export const api = {
  async boot(): Promise<Session | null> {
    if (!getToken()) return null;
    try { return await request<Session>("GET", "/api/session"); } catch { setToken(null); return null; }
  },
  async login(email: string, password: string): Promise<Session> {
    const d = await request<{ token: string; user: User; gymId: string }>("POST", "/api/auth/login", { email, password });
    setToken(d.token);
    return { user: d.user, gymId: d.gymId };
  },
  async signup(name: string, email: string, password: string): Promise<Session> {
    const d = await request<{ token: string; user: User; gymId: string }>("POST", "/api/auth/signup", { name, email, password });
    setToken(d.token);
    return { user: d.user, gymId: d.gymId };
  },
  resetRequest: (email: string) => request("POST", "/api/auth/reset-request", { email }),
  resetConfirm: (email: string, code: string, password: string) => request("POST", "/api/auth/reset-confirm", { email, code, password }),
  async logout() {
    try { await request("POST", "/api/auth/logout"); } catch { /* token may already be gone */ }
    setToken(null);
  },
  setGym: (gymId: string) => request("PATCH", "/api/session", { gymId }),
  gyms: () => request<Gym[]>("GET", "/api/gyms"),
  routes: (gymId: string) => request<Route[]>("GET", `/api/routes?gymId=${encodeURIComponent(gymId)}`),
  routeDetail: (id: string) => request<RouteDetail>("GET", `/api/routes/${id}/detail`),
  log: (userId: string, adminPassword?: string) => request<LogEntry[]>("GET", `/api/users/${userId}/log${adminPassword ? `?adminPassword=${encodeURIComponent(adminPassword)}` : ""}`),
  stats: (userId: string, adminPassword?: string) => request<UserStats>("GET", `/api/users/${userId}/stats${adminPassword ? `?adminPassword=${encodeURIComponent(adminPassword)}` : ""}`),
  logSend: (routeId: string, flash: boolean, project = false) => request<{ entry: { id: string } }>("POST", `/api/routes/${routeId}/log`, { flash, project }),
  estimate: (routeId: string, grade: number) => request("POST", `/api/routes/${routeId}/estimate`, { grade }),
  routeHistory: (gymId: string) => request<(Route & { tagNames?: string[] })[]>("GET", `/api/gyms/${gymId}/route-history`),
  tags: () => request<Tag[]>("GET", "/api/tags"),
  addTag: (routeId: string, name: string) => request("POST", `/api/routes/${routeId}/tags`, { name }),
  updateRoute: (id: string, patch: Record<string, unknown>) => request<Route>("PATCH", `/api/routes/${id}`, patch),
  deleteRoute: (id: string, password: string) => request("DELETE", `/api/routes/${id}`, { password }),
  createRoute: (payload: Record<string, unknown>) => request<Route>("POST", "/api/routes", payload),
  media: (routeId: string) => request<Media[]>("GET", `/api/routes/${routeId}/media`),
  me: (userId: string) => request<User & { projectIds?: string[] }>("GET", `/api/users/${userId}`),
  // admin (the server checks the shared passwords too; see backend/server.py)
  adminUsers: (pw: string) => request<AdminUser[]>("GET", `/api/admin/users?password=${encodeURIComponent(pw)}`),
  adminStats: (pw: string) => request<AdminStats>("GET", `/api/admin/stats?password=${encodeURIComponent(pw)}`),
  adminFeed: (pw: string) => request<AdminFeedItem[]>("GET", `/api/admin/feed?password=${encodeURIComponent(pw)}`),
  adminDeleteUser: (id: string, password: string) => request("DELETE", `/api/admin/users/${id}`, { password }),
  adminDeleteTag: (id: string, password: string) => request("DELETE", `/api/admin/tags/${id}`, { password }),
  allRoutes: () => request<Route[]>("GET", "/api/routes?includeInactive=1"),
  resetWall: (gymId: string, section: string, routesetterKey: string) => request<{ removed: number }>("POST", `/api/gyms/${gymId}/wall-sections/${section}/reset`, { routesetterKey }),
  setProjects: (userId: string, projectIds: string[]) => request("PATCH", `/api/users/${userId}`, { projectIds }),
  friends: () => request<User[]>("GET", "/api/friends"),
  deleteLog: (logId: string) => request("DELETE", `/api/log/${logId}`),

  // profile + friends
  user: (id: string) => request<User>("GET", `/api/users/${id}`),
  updateUser: (id: string, patch: Record<string, unknown>) => request<User>("PATCH", `/api/users/${id}`, patch),
  searchUsers: (q: string) => request<User[]>("GET", `/api/users/search?q=${encodeURIComponent(q)}`),
  incoming: () => request<FriendRequest[]>("GET", "/api/friends/incoming"),
  outgoing: () => request<FriendRequest[]>("GET", "/api/friends/outgoing"),
  friendRequest: (targetUserId: string) => request("POST", "/api/friends/request", { targetUserId }),
  friendRespond: (friendshipId: string, accept: boolean) => request("POST", "/api/friends/respond", { friendshipId, accept }),
  friendRemove: (friendUserId: string) => request("POST", "/api/friends/remove", { friendUserId }),
  conversations: () => request<Conversation[]>("GET", "/api/conversations"),
  thread: (friendId: string) => request<Message[]>("GET", `/api/messages/${friendId}`),
  sendMessage: (friendId: string, body: { text?: string; reelId?: string }) => request("POST", `/api/messages/${friendId}`, body),

  // clips (public route videos)
  reel: (gymId: string, sort: "recent" | "popular", offset: number, limit = 6) =>
    request<{ items: ReelItem[]; next: number | null; pics?: Record<string, string> }>(
      "GET", `/api/reel?${new URLSearchParams({ gymId, sort, offset: String(offset), limit: String(limit) })}`),
  reelItem: (id: string) => request<ReelItem>("GET", `/api/reel/${id}`),
  reelLike: (id: string) => request<{ liked: boolean; likeCount: number }>("POST", `/api/reel/${id}/like`),
  reelComments: (id: string) => request<ReelComment[]>("GET", `/api/reel/${id}/comments`),
  reelComment: (id: string, text: string) => request("POST", `/api/reel/${id}/comments`, { text }),
  reelCommentDelete: (id: string, commentId: string) => request("DELETE", `/api/reel/${id}/comments/${commentId}`),
  // Photos are shrunk to a 1280px JPEG first; videos go up as-is (server cap 25 MB). Chunked, like the legacy uploader.
  async uploadMedia(routeId: string, file: File, opts: { logEntryId?: string; visibility?: "public" | "private" } = {}) {
    const video = file.type.startsWith("video");
    if (!video && !file.type.startsWith("image")) throw new Error("Choose a photo or a video.");
    if (video && file.size > 25 * 1024 * 1024) throw new Error("Video too large (max 25MB).");
    const blob: Blob = video ? file : await (await fetch(await compressImageFile(file))).blob();
    const up = await request<{ id: string; chunkSize: number }>("POST", "/api/uploads", { kind: video ? "video" : "photo", size: blob.size });
    const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    for (let off = 0; off < blob.size; off += up.chunkSize) {
      const res = await fetch(`${BASE}/api/uploads/${up.id}?offset=${off}`, { method: "PUT", headers, body: blob.slice(off, off + up.chunkSize) });
      if (!res.ok) throw new Error("Upload failed. Try again.");
    }
    return request("POST", `/api/uploads/${up.id}/complete`, { routeId, visibility: opts.visibility || "public", logEntryId: opts.logEntryId });
  },
  deleteMedia: (id: string) => request("DELETE", `/api/media/${id}`, {}),
};
