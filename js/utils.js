// Small shared helpers used across the app.

// Deterministic seeded RNG (mulberry32) so mock data / generated route
// "photos" look the same across reloads instead of re-randomizing.
export function mulberry32(seed) {
  let a = seed;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStringToSeed(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return h;
}

export function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// Local midnight of the day starting the week containing `date`. Weeks start on
// Sunday (0) unless startDay says otherwise (0-6, Sunday = 0; the log uses Tuesday = 2).
export function weekStart(date, startDay = 0) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - startDay + 7) % 7));
  return d;
}

export const WEEKS_PER_WINDOW = 13; // ~3 months

// The week-starts of the 13-week window `offset` windows back from the one
// ending this week (offset 0 = the most recent 3 months).
export function weekWindow(offset) {
  return Array.from({ length: WEEKS_PER_WINDOW }, (_, i) => {
    const d = weekStart(new Date());
    d.setDate(d.getDate() - 7 * (offset * WEEKS_PER_WINDOW + WEEKS_PER_WINDOW - 1 - i));
    return d;
  });
}

// "Jun 28, 2026 – Sep 26, 2026" for a weekWindow() result.
export function weekWindowLabel(weeks) {
  const lastDay = new Date(weeks[weeks.length - 1]);
  lastDay.setDate(lastDay.getDate() + 6);
  return `${formatDate(weeks[0])} – ${formatDate(lastDay)}`;
}

export function formatDateTime(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

// Shared "scroll-snap track with index tracking" wiring for onboarding.js's
// tour and demoCarousel.js's app-demo strip — both scroll-snap horizontally
// and need their index kept in sync whether navigation is a button click
// (the returned scrollToIndex) or a manual swipe (the debounced listener
// here calling onIndexChange).
export function wireScrollTrack(track, onIndexChange) {
  let scrollTimer = null;
  track.addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => onIndexChange(Math.round(track.scrollLeft / track.clientWidth)), 80);
  });
  return (index) => track.scrollTo({ left: index * track.clientWidth, behavior: "smooth" });
}

// "Added today" / "Added 1 day ago" / "Added N days ago" (whole calendar days, local time).
export function addedAgo(iso) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const n = Math.max(0, Math.round((day(new Date()) - day(new Date(iso))) / 86400000));
  return n === 0 ? "Added today" : `Added ${n} day${n === 1 ? "" : "s"} ago`;
}

export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

// Ray-casting point-in-polygon test. `polygon` is an array of [x, y] pairs.
export function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function polygonCentroid(polygon) {
  const n = polygon.length;
  const sum = polygon.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
  return [sum[0] / n, sum[1] / n];
}

export function polygonBounds(polygon) {
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

// Plays a backdrop/panel's reverse-open transition (see the .closing rules
// in styles.css for .drawer-backdrop / .mini-popup-backdrop) before actually
// removing it, instead of the panel just vanishing. Falls back to an
// immediate remove if transitions are disabled (prefers-reduced-motion sets
// near-zero durations, so transitionend still fires quickly either way) —
// the timeout is only a safety net in case transitionend never fires.
export function dismissOverlay(backdrop, duration = 280) {
  backdrop.classList.add("closing");
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    backdrop.remove();
  };
  backdrop.addEventListener("transitionend", finish, { once: true });
  setTimeout(finish, duration + 80);
}

// Downscales + re-encodes an image file to a small JPEG data URL. Only the profile
// photo still uses this (it is stored inline on the user); route photos and videos go
// through data/media.js and data/upload.js.
export function compressImageFile(file, { maxDim = 1280, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error("Couldn't read that image.")); };
    img.src = objectUrl;
  });
}

// Inline style that colors an avatar's ring with that user's accent (public, so everyone sees it).
export function ringStyle(user) {
  return /^#[0-9a-f]{6}$/i.test(user?.accentColor || "") ? ` style="--ring:${user.accentColor}"` : "";
}

export function initials(name) {
  return name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
