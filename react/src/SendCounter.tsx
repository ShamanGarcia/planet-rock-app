import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

// After a send is logged: a card with a rolling-digit counter appears mid-screen, ticks from the previous total
// to the new one, holds a beat, then fades. Port of js/components/sendCounter.js; fire and forget.
const ROLL_START = 350, ROLL_MS = 700, HOLD_MS = 650;

function Counter({ total, onDone }: { total: number; onDone: () => void }) {
  const [show, setShow] = useState(false);
  const [rolled, setRolled] = useState(false);
  useEffect(() => {
    const t = [
      setTimeout(() => setShow(true), 20),
      setTimeout(() => setRolled(true), ROLL_START),
      setTimeout(() => setShow(false), ROLL_START + ROLL_MS + HOLD_MS),
      setTimeout(onDone, ROLL_START + ROLL_MS + HOLD_MS + 400),
    ];
    return () => t.forEach(clearTimeout);
  }, [onDone]);
  const to = String(total), from = String(total - 1).padStart(to.length, "0");
  return (
    <div className={`send-counter ${show ? "show" : ""}`} role="status">
      <div className="sc-card">
        <div className="sc-number" aria-label={`${total} sends`}>
          {[...to].map((d, i) => (
            <span className="sc-digit" key={i}>
              <span className="sc-roll" style={{ transform: `translateY(${-(rolled ? Number(d) : Number(from[i]))}em)` }}>
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <span key={n}>{n}</span>)}
              </span>
            </span>
          ))}
        </div>
        <div className="sc-label">Total Sends</div>
      </div>
    </div>
  );
}

const Ctx = createContext<(userId: string) => void>(() => {});
export const usePlaySendCounter = () => useContext(Ctx);

export function SendCounterProvider({ children }: { children: ReactNode }) {
  const [total, setTotal] = useState<number | null>(null);
  const play = useCallback(async (userId: string) => {
    navigator.vibrate?.([40, 70, 40]); // two quick buzzes for a logged send
    try { const s = await api.stats(userId); setTotal(s.totalClimbs + (s.rope?.totalClimbs || 0)); } catch { /* no counter if stats fail */ }
  }, []);
  const done = useCallback(() => setTotal(null), []);
  return <Ctx.Provider value={play}>{children}{total !== null && <Counter key={total} total={total} onDone={done} />}</Ctx.Provider>;
}
