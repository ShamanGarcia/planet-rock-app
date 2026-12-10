import { useSyncExternalStore } from "react";

// Admin mode, as on the old site: in memory only (a reload locks it again). The passwords are the same shared
// strings the old client uses; the server checks them too (backend/server.py).
export const ADMIN_PASSWORD = "IAMANADMIN!";
export const ADMIN_DELETE_PASSWORD = "GETOUT!";
export const ROUTESETTER_KEY = "TEARDOWN";

let unlocked = false;
const subs = new Set<() => void>();
export const unlockAdmin = () => { unlocked = true; subs.forEach((f) => f()); };
export const useAdmin = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => unlocked);
