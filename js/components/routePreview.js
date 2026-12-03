import { HOLD_COLOR_HEX, HOLD_COLOR_TEXT } from "../data/constants.js";
import { isProject } from "../data/api.js";
import { escapeHtml, clamp } from "../utils.js";

// The small card that appears above a route marker on the map: the route's grade badge
// (tap for the full drawer), a Log Send button, and a round X that overhangs its corner.
// Swiping it sideways steps to the previous/next route. The map owns what "next" means
// and where the marker is; this only draws the card and reports taps and swipes.
const SWIPE_PX = 60;
const X_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

const BOLT_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M13.5 2L5 13.5h6L10 22l9-12h-6.2z"/></svg>`;
const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13.5" r="3.2"/></svg>`;

// Log Send works in two taps: the first expands the card to reveal Flash and Camera, the
// second (onConfirm(flash)) logs the send. Flash is local state; Camera is onCamera().
export function createRoutePreview(viewport, { onOpen, onConfirm, onCamera, onClose, onStep }) {
  let el = null;
  let flash = false;
  let lastMarker = null;
  let busy = false; // a send is being logged: ignore further taps
  let swallowClick = false; // the click that ends a swipe must not open the drawer / log a send

  function wire() {
    el.addEventListener("pointerdown", (e) => {
      e.stopPropagation(); // the map underneath must not pan
      if (e.target.closest(".preview-close")) return;
      const startX = e.clientX, startY = e.clientY;
      let dx = 0, dragging = false;
      const move = (m) => {
        dx = m.clientX - startX;
        if (!dragging && Math.abs(dx) > 12 && Math.abs(dx) >= 1.5 * Math.abs(m.clientY - startY)) dragging = true;
        if (dragging) el.style.transform = `translateX(${dx}px)`;
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        el.style.transform = "";
        if (dragging) {
          swallowClick = true;
          setTimeout(() => { swallowClick = false; }, 0);
          if (Math.abs(dx) >= SWIPE_PX) onStep(dx < 0 ? 1 : -1);
        }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (swallowClick) return;
      if (e.target.closest(".preview-close")) onClose();
      else if (e.target.closest(".preview-badge")) onOpen();
      else if (e.target.closest(".preview-flash")) {
        flash = !flash;
        e.target.closest(".preview-flash").classList.toggle("on", flash);
      } else if (e.target.closest(".preview-camera")) onCamera();
      else if (e.target.closest(".preview-send")) {
        if (!el.classList.contains("expanded")) {
          el.classList.add("expanded");
          const t0 = performance.now(); // the card grows downward, so keep it above its marker while it does
          const follow = () => { place(lastMarker); if (el && performance.now() - t0 < 260) requestAnimationFrame(follow); };
          follow();
        } else if (!busy) {
          busy = true;
          Promise.resolve(onConfirm(flash)).finally(() => { busy = false; });
        }
      }
    });
  }

  // route: { id, label, holdType, holdColor } (label is the grade text drawn on the marker).
  function show(route, { slideFrom = 0 } = {}) {
    if (!el) {
      el = document.createElement("div");
      el.className = "route-preview";
      viewport.appendChild(el);
      wire();
    }
    el.classList.toggle("project", isProject(route.id));
    const key = [route.id, route.label, route.holdType, route.holdColor].join("|");
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      el.innerHTML = `
      <button type="button" class="preview-close" aria-label="Close preview">${X_ICON}</button>
      <button type="button" class="grade-badge preview-badge" style="background:${HOLD_COLOR_HEX[route.holdColor]};color:${HOLD_COLOR_TEXT[route.holdColor]};" aria-label="Open route details">
        <div class="g-value">${escapeHtml(route.label)}</div>
        ${route.holdType ? `<div class="g-label">${escapeHtml(route.holdType)}</div>` : ""}
        <div class="g-hint">click for more</div>
      </button>
      <button type="button" class="btn btn-primary preview-send">Log Send</button>
      <div class="preview-extra"><div>
        <button type="button" class="preview-camera" aria-label="Add a photo or video">${CAMERA_ICON}</button>
        <button type="button" class="preview-flash" aria-label="Flash">${BOLT_ICON}</button>
      </div></div>`;
      flash = false;
    }
    if (slideFrom) el.animate([{ opacity: 0, translate: `${slideFrom * 36}px` }, { opacity: 1, translate: "0" }], { duration: 180, easing: "ease-out" });
  }

  // Centers the card above the marker (below it when there's no room), kept inside the map.
  function place(markerEl) {
    if (!el || !markerEl) return;
    lastMarker = markerEl;
    el.style.setProperty("--pv-badge-h", `${el.querySelector(".preview-badge").offsetHeight}px`);
    const v = viewport.getBoundingClientRect(), m = markerEl.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight, gap = 12;
    el.style.left = `${clamp(m.left + m.width / 2 - v.left - w / 2, 14, Math.max(14, v.width - w - 14))}px`;
    let top = m.top - v.top - h - gap;
    if (top < 14) top = m.bottom - v.top + gap;
    el.style.top = `${top}px`;
  }

  function hide() {
    el?.remove();
    el = null;
  }

  return { show, place, hide, isOpen: () => el !== null };
}
