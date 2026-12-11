// iOS Safari slides its toolbar back in whenever a vertical drag reaches the page itself. The map already cancels
// those drags; this does the same for every page: a vertical touch-drag is cancelled unless it starts inside a
// scroller that can still move in that direction (so lists, sheets and the log keep scrolling normally).
function scroller(el: Element | null, dy: number): boolean {
  for (; el && el !== document.documentElement; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
    if (dy > 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true; // can still scroll that way
  }
  return false;
}

export function lockPageScroll() {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  let x0 = 0, y0 = 0;
  document.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (e.touches.length > 1 || !e.cancelable) return;
    const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
    if (Math.abs(dy) <= Math.abs(dx)) return; // sideways drags (swipe rows, sliders) are left alone
    if (!scroller(e.target as Element, dy)) e.preventDefault();
  }, { passive: false });
}
