// Mouse-wheel "gravity": a notched wheel normally jumps the page in hard steps. This lets each notch push the nearest
// scrollable list, which then coasts to a stop (exponential ease). Trackpads and touch already glide natively
// (small deltas / momentum), so they are left alone, as is anyone who prefers reduced motion.
const glides = new WeakMap<HTMLElement, { target: number; raf: number }>();

function scrollParent(el: Element | null): HTMLElement | null {
  for (; el && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight + 1) return el as HTMLElement;
  }
  return null;
}

export function installSmoothWheel() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.deltaX || e.defaultPrevented || e.target instanceof Element && e.target.closest(".map-viewport, .map-canvas, select, textarea")) return;
    if (e.deltaMode === 0 && Math.abs(e.deltaY) < 50) return; // trackpad: already smooth
    const el = scrollParent(e.target as Element);
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    const g = glides.get(el) || { target: el.scrollTop, raf: 0 };
    const delta = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    const next = Math.min(max, Math.max(0, (g.raf ? g.target : el.scrollTop) + delta));
    if (next === el.scrollTop && !g.raf) return; // at an edge: let the page behind it scroll
    e.preventDefault();
    g.target = next;
    if (!g.raf) {
      let prev = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(now - prev, 32); prev = now;
        const diff = g.target - el.scrollTop;
        el.scrollTop += diff * (1 - Math.exp(-dt / 110)); // time constant 110ms
        if (Math.abs(g.target - el.scrollTop) > 0.5) g.raf = requestAnimationFrame(tick); else { el.scrollTop = g.target; g.raf = 0; }
      };
      g.raf = requestAnimationFrame(tick);
    }
    glides.set(el, g);
  }, { passive: false });
}
