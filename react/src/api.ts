// Typed client for the existing Matchbook backend (backend/server.py). Same endpoints, same Bearer token
// key as the legacy site; the only difference is VITE_API_BASE, so the beta site can call thematchbook.org.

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

export interface User { id: string; name: string; email?: string; [k: string]: unknown }
export interface Session { user: User; gymId: string }
export interface Gym { id: string; name: string; resets?: Record<string, string>; [k: string]: unknown }
export interface Route {
  id: string; gymId: string; discipline?: "boulder" | "rope"; wallSection: string | null;
  mapX: number; mapY: number; holdColor: string; holdType: string; holdTypes?: string[];
  officialGrade: number | null; communityGrade: number | null; finishes: number; mediaCount: number;
  tags: string[]; climbTypes?: string[]; routeTitle?: string; active: boolean; createdAt?: string;
}
export interface LogEntry {
  id: string; routeId: string; flash?: boolean; completedAt: string;
  route: Route | null; snapshot?: Partial<Route> | null; estimatedGrade: number | null;
}
export interface DisciplineStats { totalClimbs: number; highestGrade: number | null; gradeDistribution: number[]; favoriteHoldTypeCalculated: string | null; favoriteStyleCalculated: string | null }
export interface UserStats extends DisciplineStats { rope: DisciplineStats }
export interface RouteDetail {
  route: Route; communityGrade: number | null; finishes: number; mySends: number; myEstimate: number | null;
  senders?: unknown[]; tagDetails?: { id: string; name: string; votes?: number }[];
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
  async logout() {
    try { await request("POST", "/api/auth/logout"); } catch { /* token may already be gone */ }
    setToken(null);
  },
  gyms: () => request<Gym[]>("GET", "/api/gyms"),
  routes: (gymId: string) => request<Route[]>("GET", `/api/routes?gymId=${encodeURIComponent(gymId)}`),
  routeDetail: (id: string) => request<RouteDetail>("GET", `/api/routes/${id}/detail`),
  log: (userId: string) => request<LogEntry[]>("GET", `/api/users/${userId}/log`),
  stats: (userId: string) => request<UserStats>("GET", `/api/users/${userId}/stats`),
  logSend: (routeId: string, flash: boolean) => request("POST", `/api/routes/${routeId}/log`, { flash }),
  estimate: (routeId: string, grade: number) => request("POST", `/api/routes/${routeId}/estimate`, { grade }),
};
