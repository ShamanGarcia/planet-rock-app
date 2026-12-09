import { createContext, useContext } from "react";
import type { Session } from "./api";

export interface SessionValue extends Session { logout: () => Promise<void> }
export const SessionCtx = createContext<SessionValue | null>(null);
export const useSession = () => useContext(SessionCtx)!;
