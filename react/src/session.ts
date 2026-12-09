import { createContext, useContext } from "react";
import type { Session, User } from "./api";

export interface SessionValue extends Session { logout: () => Promise<void>; setUser: (u: User) => void }
export const SessionCtx = createContext<SessionValue | null>(null);
export const useSession = () => useContext(SessionCtx)!;
