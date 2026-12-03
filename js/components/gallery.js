import { getRouteMedia, deleteMedia, getCurrentUser } from "../data/api.js";
import { getLocalMediaForRoute, deleteLocalMedia } from "../data/localMedia.js";
import { enqueueUpload } from "../data/upload.js";
import { isMediaFile } from "../data/media.js";
import { isAdminUnlocked } from "../adminAuth.js";
import { showToast } from "./toast.js";
import { escapeHtml, formatDateTime, dismissOverlay } from "../utils.js";

// Merges the shared (server) gallery with anything this device kept private
// because it was too large to upload (see SHARED_*_LIMIT_BYTES). Device-
// only items are always personal to this viewer, so they lead the list;
// `shared` already comes back from the server with the viewer's own private
// uploads pinned first and everything else newest-first — that order is
// kept as-is rather than re-sorted by date here.
export async function getCombinedMedia(routeId) {
  const [shared, local] = await Promise.all([
    getRouteMedia(routeId).catch(() => []),
    getLocalMediaForRoute(routeId).catch(() => []),
  ]);
  local.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return [...local, ...shared];
}

function isPrivate(m) {
  return m.isLocal || m.visibility === "private";
}

export const isMine = (m) => m.isLocal || m.uploadedBy === getCurrentUser()?.id;
// Uploaders remove their own; an unlocked admin can remove anyone's.
export const canRemove = (m) => isMine(m) || isAdminUnlocked();

// Small square used for a route's media in the drawer, the log prompt and the removal list.
export function previewThumbHTML(m) {
  return `<div class="gallery-preview-thumb">
    ${isPrivate(m) ? `<span class="gallery-lock" title="Private — only you can see this">PRIVATE</span>` : ""}
    ${m.type === "video" ? `${m.posterUrl ? `<img src="${m.posterUrl}" alt="" loading="lazy"/>` : `<video src="${m.url}" muted preload="metadata"></video>`}<span class="gallery-play">PLAY</span>` : `<img src="${m.url}" alt="" loading="lazy"/>`}
  </div>`;
}

// Asks first. The server drops the file together with its likes and comments.
export function confirmDeleteMedia(m, onDone) {
  const backdrop = document.createElement("div");
  backdrop.className = "mini-popup-backdrop";
  document.body.appendChild(backdrop);
  const what = m.type === "video" ? "clip" : "photo";
  backdrop.innerHTML = `
    <div class="mini-popup" role="dialog" aria-modal="true" aria-label="Delete ${what}">
      <div class="mini-popup-title">Delete this ${what}?</div>
      <div class="page-sub" style="text-align:center;">${m.type === "video" && !isPrivate(m) ? "Its likes and comments are deleted too. " : ""}This can't be undone.</div>
      <button class="btn btn-danger btn-block" id="dm-ok">Delete</button>
      <button class="btn btn-ghost btn-block" id="dm-cancel">Cancel</button>
    </div>`;
  const close = () => dismissOverlay(backdrop);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelector("#dm-cancel").addEventListener("click", close);
  const ok = backdrop.querySelector("#dm-ok");
  ok.addEventListener("click", async () => {
    ok.disabled = true;
    try {
      await (m.isLocal ? deleteLocalMedia(m.id) : deleteMedia(m.id));
    } catch (err) {
      ok.disabled = false;
      showToast(err.message);
      return;
    }
    close();
    showToast(`Deleted the ${what}`);
    onDone?.();
  });
}

// Everything on this route the viewer may delete (their own, or all of it for an unlocked admin).
export async function openRemoveMedia(routeId, label, { onChanged } = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = "mini-popup-backdrop";
  document.body.appendChild(backdrop);
  const close = () => dismissOverlay(backdrop);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });

  async function render() {
    const list = (await getCombinedMedia(routeId).catch(() => [])).filter(canRemove);
    backdrop.innerHTML = `
      <div class="mini-popup" role="dialog" aria-modal="true" aria-label="Remove media">
        <div class="mini-popup-title">Remove Media</div>
        <div class="page-sub" style="text-align:center;">${escapeHtml(label)}</div>
        <div class="media-remove-list">${list.length ? list.map((m) => `
          <div class="cm-row">
            ${previewThumbHTML(m)}
            <div class="cm-body">${m.type === "video" ? "Clip" : "Photo"}<div class="cm-time">${escapeHtml(m.isLocal ? "On this device" : m.uploadedByName || "")} · ${formatDateTime(m.createdAt)}</div></div>
            <button type="button" class="cm-del" data-del="${m.id}">Delete</button>
          </div>`).join("") : `<div class="empty-state">Nothing to remove.</div>`}</div>
        <button class="btn btn-ghost btn-block" id="rm-close">Close</button>
      </div>`;
    backdrop.querySelector("#rm-close").addEventListener("click", close);
    backdrop.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      confirmDeleteMedia(list.find((m) => m.id === b.dataset.del), () => { onChanged?.(); render(); });
    }));
  }
  render();
}

function mediaThumbHTML(m, idx) {
  const lockBadge = isPrivate(m) ? `<span class="gallery-lock" title="Private — only you can see this">PRIVATE</span>` : "";
  return m.type === "video"
    ? `<button class="gallery-item" data-idx="${idx}" aria-label="Play video">${lockBadge}${m.posterUrl ? `<img src="${m.posterUrl}" alt="" loading="lazy"/>` : `<video src="${m.url}" muted preload="metadata"></video>`}<span class="gallery-play">PLAY</span></button>`
    : `<button class="gallery-item" data-idx="${idx}" aria-label="View photo">${lockBadge}<img src="${m.url}" alt="" loading="lazy"/></button>`;
}

function openLightbox(media, startIndex) {
  let index = startIndex;
  const overlay = document.createElement("div");
  overlay.className = "lightbox-overlay";
  document.body.appendChild(overlay);

  function render() {
    const m = media[index];
    overlay.innerHTML = `
      <button class="lightbox-close" aria-label="Close">X</button>
      ${media.length > 1 ? `<button class="lightbox-nav lightbox-prev" aria-label="Previous">‹</button>` : ""}
      <div class="lightbox-media">
        ${m.type === "video" ? `<video src="${m.url}" poster="${m.posterUrl || ""}" controls autoplay playsinline></video>` : `<img src="${m.url}" alt=""/>`}
      </div>
      ${media.length > 1 ? `<button class="lightbox-nav lightbox-next" aria-label="Next">›</button>` : ""}
      <div class="lightbox-caption">${isPrivate(m) ? "Private" : escapeHtml(m.uploadedByName || "")} · ${formatDateTime(m.createdAt)}</div>
    `;
    overlay.querySelector(".lightbox-close").addEventListener("click", close);
    overlay.querySelector(".lightbox-prev")?.addEventListener("click", () => { index = (index - 1 + media.length) % media.length; render(); });
    overlay.querySelector(".lightbox-next")?.addEventListener("click", () => { index = (index + 1) % media.length; render(); });
  }

  function close() {
    dismissOverlay(overlay, 160);
    document.removeEventListener("keydown", onKey);
  }
  function onKey(e) {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") { index = (index - 1 + media.length) % media.length; render(); }
    else if (e.key === "ArrowRight") { index = (index + 1) % media.length; render(); }
  }
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });

  render();
}

export async function openFullGallery(routeId, label) {
  const backdrop = document.createElement("div");
  backdrop.className = "drawer-backdrop";
  document.body.appendChild(backdrop);
  backdrop.innerHTML = `
    <div class="drawer" role="dialog" aria-modal="true" aria-label="Gallery for ${escapeHtml(label)}">
      <div class="drawer-handle"></div>
      <div class="drawer-header"><h2>${escapeHtml(label)} Gallery</h2><button class="icon-btn" style="background:#efece5;color:#1b1d21" id="gal-close">X</button></div>
      <div id="gal-body"><div class="empty-state">Loading…</div></div>
    </div>
  `;
  backdrop.querySelector("#gal-close").addEventListener("click", () => dismissOverlay(backdrop));
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) dismissOverlay(backdrop); });

  let media = [];
  try {
    media = await getCombinedMedia(routeId);
  } catch {
    backdrop.querySelector("#gal-body").innerHTML = `<div class="empty-state">Couldn't load the gallery.</div>`;
    return;
  }

  const body = backdrop.querySelector("#gal-body");
  if (!media.length) {
    body.innerHTML = `<div class="empty-state"><div>No photos or videos yet for this route.</div><div class="page-sub">Attach one next time you log a send.</div></div>`;
    return;
  }
  body.innerHTML = `${media.some(canRemove) ? `<button class="btn btn-outline btn-sm" id="gal-remove" style="margin-bottom:10px;">Remove Media</button>` : ""}<div class="gallery-grid">${media.map(mediaThumbHTML).join("")}</div>`;
  body.querySelector("#gal-remove")?.addEventListener("click", () => {
    dismissOverlay(backdrop);
    openRemoveMedia(routeId, label, { onChanged: () => openFullGallery(routeId, label) });
  });
  body.querySelectorAll(".gallery-item").forEach((btn) => {
    btn.addEventListener("click", () => openLightbox(media, Number(btn.getAttribute("data-idx"))));
  });
}

// Lets the climber attach their own photo/video to a route's gallery, with
// an explicit public/private choice. Picking only previews the file; Add hands it to
// the background uploader (data/upload.js), closes this popup and the top bubble
// takes over. `onAdded` runs once the upload has actually finished.
export function openAddMediaForm(routeId, label, { onAdded } = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = "mini-popup-backdrop";
  document.body.appendChild(backdrop);

  let file = null;
  let previewUrl = null; // object URL for the picked file: instant, no reading or encoding
  let visibility = "public";
  let error = "";

  function close() {
    URL.revokeObjectURL(previewUrl);
    dismissOverlay(backdrop);
  }

  function render() {
    backdrop.innerHTML = `
      <div class="mini-popup" role="dialog" aria-modal="true" aria-label="Add your climb">
        <div class="mini-popup-title">Add Your Climb</div>
        <div class="page-sub" style="text-align:center;">${escapeHtml(label)}</div>
        ${error ? `<div class="auth-error">${escapeHtml(error)}</div>` : ""}
        ${file ? `
          <div class="route-photo" style="max-height:160px;margin-bottom:6px;">
            ${file.type.startsWith("video") ? `<video src="${previewUrl}" style="width:100%;height:100%;object-fit:cover;" muted playsinline></video>` : `<img src="${previewUrl}" alt="" style="width:100%;height:100%;object-fit:cover;"/>`}
          </div>
        ` : ""}
        <input type="file" accept="image/*,video/*" id="am-input" class="visually-hidden"/>
        <button type="button" class="btn btn-outline btn-sm btn-block" id="am-pick-btn">
          ${file ? "Choose a Different File" : "Choose Photo or Video"}
        </button>
        <div class="field" style="margin-top:10px;margin-bottom:0;">
          <label>Visibility</label>
          <select id="am-visibility">
            <option value="public" ${visibility === "public" ? "selected" : ""}>Public — everyone can see it</option>
            <option value="private" ${visibility === "private" ? "selected" : ""}>Private — only you can see it</option>
          </select>
        </div>
        <div class="field-hint">A private climb always shows first when you view this gallery — no one else sees it at all.</div>
        <button class="btn btn-primary btn-block" id="am-submit" ${file ? "" : "disabled"} style="margin-top:4px;">Add</button>
        <button class="btn btn-ghost btn-block" id="am-cancel">Cancel</button>
      </div>
    `;

    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector("#am-cancel").addEventListener("click", close);

    backdrop.querySelector("#am-visibility").addEventListener("change", (e) => { visibility = e.target.value; });

    const input = backdrop.querySelector("#am-input");
    backdrop.querySelector("#am-pick-btn").addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const picked = input.files?.[0];
      if (!picked) return;
      if (!isMediaFile(picked)) { error = "Choose a photo or a video."; render(); return; }
      URL.revokeObjectURL(previewUrl);
      file = picked;
      previewUrl = URL.createObjectURL(picked);
      error = "";
      render();
    });

    backdrop.querySelector("#am-submit").addEventListener("click", () => {
      if (!file) return;
      enqueueUpload({ routeId, file, visibility, onDone: onAdded });
      close();
    });
  }

  render();
}

// Small "show gallery" prompt, opened from a tap on a route elsewhere in the
// app (e.g. a climbing log row) before committing to the full viewer. The viewer's
// own media shows above the buttons, and "Add Your Climb" turns into "Delete Media".
export async function openGalleryPrompt(routeId, label) {
  const mine = (await getCombinedMedia(routeId).catch(() => [])).filter(isMine);
  const backdrop = document.createElement("div");
  backdrop.className = "mini-popup-backdrop";
  document.body.appendChild(backdrop);
  backdrop.innerHTML = `
    <div class="mini-popup" role="dialog" aria-modal="true">
      <div class="mini-popup-title">${escapeHtml(label)}</div>
      ${mine.length ? `<div class="gallery-preview-row" style="justify-content:center;flex-wrap:wrap;">${mine.map(previewThumbHTML).join("")}</div>` : ""}
      <button class="btn btn-primary btn-sm btn-block" id="mp-gallery">Show Gallery</button>
      ${mine.length
        ? `<button class="btn btn-outline btn-sm btn-block" id="mp-delete">Delete Media</button>`
        : `<button class="btn btn-outline btn-sm btn-block" id="mp-add">Add Your Climb</button>`}
      <button class="btn btn-ghost btn-sm btn-block" id="mp-close">Close</button>
    </div>
  `;
  function close() { dismissOverlay(backdrop); }
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelector("#mp-close").addEventListener("click", close);
  backdrop.querySelector("#mp-gallery").addEventListener("click", () => {
    close();
    openFullGallery(routeId, label);
  });
  backdrop.querySelector("#mp-add")?.addEventListener("click", () => {
    close();
    openAddMediaForm(routeId, label);
  });
  backdrop.querySelector("#mp-delete")?.addEventListener("click", () => {
    close();
    openRemoveMedia(routeId, label);
  });
}
