import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ROUTESETTER_KEY } from "./admin";

const EASE = [0.32, 0.72, 0, 1] as const;

// A small centred dialog (the old site's "mini popup"): dims the page, springs in, closes on a backdrop tap or Escape.
export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="bd" className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.16 } }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
          onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div className="modal-card" role="dialog" aria-modal="true" aria-label={title}
            initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.2, ease: EASE } }} exit={{ opacity: 0, y: 8, scale: 0.97, transition: { duration: 0.12, ease: EASE } }}>
            <h3 className="modal-title">{title}</h3>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>, document.body);
}

// Password prompt: the confirm button stays off until the exact shared password is typed (same as the old site).
export function PasswordModal({ open, onClose, title, message, expected, confirmLabel = "CONFIRM", danger, onConfirm }: {
  open: boolean; onClose: () => void; title: string; message?: string; expected: string; confirmLabel?: string; danger?: boolean;
  onConfirm: (password: string) => Promise<void> | void;
}) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setPw(""); setErr(""); setBusy(false); } }, [open]);
  const go = async () => {
    setBusy(true); setErr("");
    try { await onConfirm(pw); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {message && <p className="modal-sub">{message}</p>}
      {err && <div className="modal-error" role="alert">{err}</div>}
      <label className="modal-field">Password
        <input type="password" autoComplete="off" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && pw === expected && !busy) go(); }} />
      </label>
      <button type="button" className={`btn-block ${danger ? "danger" : "primary"}`} disabled={pw !== expected || busy} onClick={go}>{busy ? "Working…" : confirmLabel}</button>
      <button type="button" className="btn-block ghost" onClick={onClose}>Cancel</button>
    </Modal>
  );
}

// "Do you wish to reset this wall": a YES checkbox plus the routesetter key unlock RESET, as on the old site.
export function ResetWallModal({ open, onClose, wallName, onReset }: { open: boolean; onClose: () => void; wallName: string; onReset: (key: string) => Promise<void> }) {
  const [yes, setYes] = useState(false);
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setYes(false); setKey(""); setErr(""); setBusy(false); } }, [open]);
  const go = async () => {
    setBusy(true); setErr("");
    try { await onReset(key); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Do you wish to reset this wall">
      <p className="modal-sub">{wallName} — this removes every route currently posted here.</p>
      {err && <div className="modal-error" role="alert">{err}</div>}
      <label className="modal-check"><input type="checkbox" checked={yes} onChange={(e) => setYes(e.target.checked)} /> YES</label>
      <label className="modal-field">ROUTESETTER KEY:
        <input type="text" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <button type="button" className="btn-block danger" disabled={!(yes && key === ROUTESETTER_KEY) || busy} onClick={go}>{busy ? "Resetting…" : "RESET"}</button>
      <button type="button" className="btn-block ghost" onClick={onClose}>Cancel</button>
    </Modal>
  );
}
