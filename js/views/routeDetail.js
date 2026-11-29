import {
  getRouteDetail, addTagToRoute, getAllTags, submitGradeEstimate,
  getAcceptedFriends, updateRoute, deleteRoute, getCurrentUser, isProject, setProject,
} from "../data/api.js";
import {
  formatGrade, formatEstimate, MAX_GRADE, ROPE_BASE_GRADES, CLIMB_TYPES, CLIMB_TYPE_LABELS, disciplineOf, gradeScaleLabel,
  HOLD_COLOR_HEX, HOLD_COLOR_TEXT, HOLD_COLORS, HOLD_TYPES, routeLabel,
} from "../data/constants.js";
import { renderRadarChart } from "../components/charts.js";
import { openGradePopover, closeGradePopover, gradePopoverAnchor } from "../components/gradePopover.js";
import { openLogSendSheet } from "../components/logSendSheet.js";
import { openFullGallery, getCombinedMedia, openAddMediaForm, openRemoveMedia, previewThumbHTML, canRemove } from "../components/gallery.js";
import { openPasswordPromptModal } from "../components/passwordPromptModal.js";
import { showToast } from "../components/toast.js";
import { escapeHtml, dismissOverlay } from "../utils.js";

// Same shared-password pattern as resetWallModal's ROUTESETTER_KEY, scoped
// to pulling a single climb off the map entirely.
const DELETE_PASSWORD = "TAKEAWAY";

export function openRouteDetail(routeId, { onClose, onChanged } = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = "drawer-backdrop";
  document.body.appendChild(backdrop);

  // Resets each time the drawer is opened — this just guards against
  // mashing the button right after a send, not a permanent "already sent"
  // lock (repeat sends on another visit are still allowed).
  let justSent = false;
  let sentClickCount = 0;

  // Grades picked here are held until the drawer closes, so the page isn't refreshed under the user's thumb.
  let pending = {}; // { official?: grade|null, estimate?: grade }
  let projectDirty = false; // project toggled: the map hears about it when the drawer closes
  async function flushGrades() {
    const p = pending;
    pending = {};
    if (!Object.keys(p).length && !projectDirty) return;
    projectDirty = false;
    try {
      if ("official" in p) await updateRoute(routeId, { officialGrade: p.official });
      if ("estimate" in p) await submitGradeEstimate(routeId, p.estimate);
    } catch (err) { showToast(err.message); }
    onChanged?.();
  }

  async function close() {
    closeGradePopover();
    dismissOverlay(backdrop);
    document.removeEventListener("keydown", escHandler);
    await flushGrades();
    onClose?.();
  }

  function escHandler(e) { if (e.key === "Escape") close(); }
  document.addEventListener("keydown", escHandler);

  // Every sender with a public log shows up here (not just friends) —
  // friends are just sorted to the top, and the current user is excluded
  // since their own status is already shown via the Log Send button.
  async function getClimbersWhoSent(senders) {
    const me = getCurrentUser();
    let friendIds = new Set();
    try { friendIds = new Set((await getAcceptedFriends()).map((f) => f.id)); } catch { /* no friends list available */ }
    return senders
      .filter((s) => s.id !== me?.id)
      .sort((a, b) => {
        const aFriend = friendIds.has(a.id), bFriend = friendIds.has(b.id);
        if (aFriend !== bFriend) return aFriend ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  async function render() {
    let detail;
    try {
      detail = await getRouteDetail(routeId);
    } catch {
      close();
      return;
    }
    const { route, tagDetails, communityGrade, gradeDistribution, mySends, senders } = detail;
    if ("official" in pending) route.officialGrade = pending.official; // not saved yet, but it's what the user picked
    const myEstimate = "estimate" in pending ? pending.estimate : detail.myEstimate;
    const media = await getCombinedMedia(routeId);
    const label = routeLabel(route);
    const discipline = disciplineOf(route);
    const rope = discipline === "rope";
    const hasEstimates = gradeDistribution.some((c) => c > 0);
    const linkedTagIds = new Set(route.tags);
    const availableTags = (await getAllTags())
      .filter((t) => !linkedTagIds.has(t.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    const alreadySent = justSent || mySends > 0;
    const climbersSent = await getClimbersWhoSent(senders);

    backdrop.innerHTML = `
      <div class="drawer ${isProject(routeId) ? "project" : ""}" role="dialog" aria-modal="true" aria-label="Route details for ${escapeHtml(label)}">
        <div class="drawer-handle"></div>
        <div class="drawer-header">
          <div class="route-title-row" style="width:100%; justify-content:flex-end; gap:8px;">
            ${!route.active ? '<span class="badge-soft">Retired</span>' : ""}
            <button type="button" class="icon-btn project-btn ${isProject(routeId) ? "on" : ""}" id="rd-project" aria-pressed="${isProject(routeId)}" aria-label="Project" title="Mark as a project"><span class="pb-text">PROJECT</span><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.9 6.2 6.8.8-5 4.7 1.3 6.7-6-3.3-6 3.3 1.3-6.7-5-4.7 6.8-.8z"/></svg></button>
            <button class="icon-btn" style="background:#efece5;color:#1b1d21" id="rd-adjust" aria-label="Adjust color and hold type" title="Adjust color and hold type"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></button>
            <button class="icon-btn" style="background:#efece5;color:#1b1d21" id="rd-close" aria-label="Close">X</button>
          </div>
        </div>

        ${rope && (route.routeTitle || route.setterInitials || (route.climbTypes || []).length) ? `
        <div class="rope-meta">
          ${route.routeTitle ? `<div class="rope-meta-title">${escapeHtml(route.routeTitle)}</div>` : ""}
          ${route.setterInitials ? `<div class="page-sub">Set by ${escapeHtml(route.setterInitials)}</div>` : ""}
          ${(route.climbTypes || []).length ? `<div class="chip-row">${route.climbTypes.map((t) => `<span class="chip">${escapeHtml(CLIMB_TYPE_LABELS[t] || t)}</span>`).join("")}</div>` : ""}
        </div>` : ""}


        ${mySends ? `<div class="page-sub">You've sent this ${mySends}×</div>` : ""}

        <div class="grade-badges">
          <div class="grade-badge" style="background:${HOLD_COLOR_HEX[route.holdColor]};color:${HOLD_COLOR_TEXT[route.holdColor]};">
            <div class="g-label">Official Grade</div>
            <div class="g-value">${formatGrade(route.officialGrade, discipline)}</div>
            ${route.holdType ? `<div class="g-label" style="margin-top:2px;">${escapeHtml(route.holdType)}</div>` : ""}
          </div>
          <button type="button" class="grade-badge" id="rd-community-badge" aria-label="View grade distribution">
            <div class="g-label">Community Estimate</div>
            <div class="g-value">${communityGrade === null ? "—" : formatEstimate(communityGrade, discipline)}</div>
            <div class="g-hint">*click for details</div>
          </button>
        </div>

        <div class="section-title">Grade</div>
        <div class="estimate-form">
          <div class="grade-control-col">
            <span class="g-label">Official Grade</span>
            <button type="button" class="grade-cell" id="rd-official-grade" aria-label="Set official grade">${formatGrade(route.officialGrade, discipline)}</button>
          </div>
          <div class="grade-control-col">
            <span class="g-label">Estimated Grade</span>
            <button type="button" class="grade-cell" id="rd-estimate-grade" aria-label="Submit grade estimate">${myEstimate === null || myEstimate === undefined ? "Select grade" : formatGrade(myEstimate, discipline)}</button>
          </div>
        </div>

        <div class="section-title">Route Tags</div>
        <div id="rd-tags" class="chip-row">
          ${tagDetails.length ? tagDetails.map((t) => tagRow(t)).join("") : `<div class="page-sub">No tags yet — be the first to add one.</div>`}
        </div>
        <div class="add-tag-row">
          <select id="rd-tag-select">
            <option value="">Add existing tag…</option>
            ${availableTags.map((t) => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join("")}
          </select>
          <input type="text" id="rd-new-tag-input" placeholder="Or propose a new tag…" />
          <button class="btn btn-outline btn-sm" id="rd-add-tag-btn">Add</button>
        </div>

        <div class="section-title" style="display:flex;align-items:center;justify-content:space-between;">
          Gallery
          <span style="display:flex;gap:6px;">
            ${media.some(canRemove) ? `<button class="btn btn-outline btn-sm" id="rd-remove-media">Remove Media</button>` : ""}
            <button class="btn btn-outline btn-sm" id="rd-add-media">Add</button>
          </span>
        </div>
        ${media.length ? `
          <div class="gallery-preview-row">
            ${media.slice(0, 4).map(previewThumbHTML).join("")}
          </div>
          <button class="btn btn-outline btn-sm btn-block" id="rd-view-gallery" style="margin-top:8px;">View Gallery (${media.length})</button>
        ` : `<div class="page-sub">No photos or videos yet.</div>`}

        <div class="log-send-bar">
          <button class="btn ${alreadySent ? "btn-success" : "btn-primary"} btn-block" id="rd-log-send" ${!route.active ? "disabled" : ""} style="${alreadySent ? "cursor:default;" : ""}">
            ${alreadySent ? "SENT!" : "Log Send"}
          </button>
        </div>

        <div class="section-title">Climbers Who've Sent This</div>
        ${climbersSent.length
          ? `<div class="chip-row">${climbersSent.map((c) => `<span class="chip">${escapeHtml(c.name)}</span>`).join("")}</div>`
          : `<div class="page-sub">No one has sent this yet.</div>`}

        <button class="btn btn-danger btn-block" id="rd-delete-route" style="margin-top:20px;">Delete This Climb</button>
      </div>
    `;

    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector("#rd-close").addEventListener("click", close);
    backdrop.querySelector("#rd-view-gallery")?.addEventListener("click", () => openFullGallery(routeId, label));
    backdrop.querySelector("#rd-add-media").addEventListener("click", () => openAddMediaForm(routeId, label, { onAdded: () => { if (backdrop.isConnected) render(); } })); // runs when the background upload lands
    backdrop.querySelector("#rd-remove-media")?.addEventListener("click", () => openRemoveMedia(routeId, label, { onChanged: () => { if (backdrop.isConnected) render(); } }));
    const projectBtn = backdrop.querySelector("#rd-project");
    projectBtn.addEventListener("click", async () => {
      const on = !projectBtn.classList.contains("on");
      const show = (v) => {
        projectBtn.classList.toggle("on", v);
        projectBtn.setAttribute("aria-pressed", String(v));
        backdrop.querySelector(".drawer").classList.toggle("project", v);
      };
      show(on);
      try { await setProject(routeId, on); projectDirty = true; } catch (err) { show(!on); showToast(err.message); }
    });
    backdrop.querySelector("#rd-adjust").addEventListener("click", () => openAdjustPopup(route, rope));
    backdrop.querySelector("#rd-community-badge").addEventListener("click", () => openGradeDistributionPopup(hasEstimates, gradeDistribution, discipline));

    // Same chooser as the list view's grade cells; tapping the open one's button closes it.
    function wireGradeButton(id, opts) {
      const btn = backdrop.querySelector(id);
      btn.addEventListener("click", () => {
        if (gradePopoverAnchor() === btn) { closeGradePopover(); return; }
        openGradePopover(btn, { discipline, ...opts() });
      });
    }
    const official = backdrop.querySelector("#rd-official-grade"), estimate = backdrop.querySelector("#rd-estimate-grade");
    wireGradeButton("#rd-official-grade", () => ({
      title: "Official grade", current: route.officialGrade ?? null, allowUngraded: true,
      onPreview: (grade) => { pending.official = route.officialGrade = grade; official.textContent = formatGrade(grade, discipline); },
    }));
    wireGradeButton("#rd-estimate-grade", () => ({
      title: "Your estimate", current: pending.estimate ?? myEstimate ?? undefined,
      onPreview: (grade) => { pending.estimate = grade; estimate.textContent = formatGrade(grade, discipline); },
    }));

    backdrop.querySelector("#rd-delete-route").addEventListener("click", () => {
      openPasswordPromptModal({
        title: "Delete this climb?",
        message: `${label} — this removes it from the map for everyone. This can't be undone.`,
        expectedPassword: DELETE_PASSWORD,
        confirmLabel: "DELETE",
        danger: true,
        onConfirm: async (pw) => {
          await deleteRoute(routeId, pw);
          showToast(`Removed ${label} from the map`);
          onChanged?.();
          close();
        },
      });
    });

    backdrop.querySelector("#rd-add-tag-btn").addEventListener("click", async () => {
      const select = backdrop.querySelector("#rd-tag-select");
      const input = backdrop.querySelector("#rd-new-tag-input");
      const opt = select.selectedOptions[0];
      const newName = input.value.trim();
      if (!select.value && !newName) return;
      if (select.value && opt) await addTagToRoute(routeId, opt.textContent);
      if (newName) {
        const allTags = await getAllTags();
        if (allTags.some((t) => t.name.toLowerCase() === newName.toLowerCase())) {
          showToast("Already a tag!");
        } else {
          await addTagToRoute(routeId, newName);
        }
      }
      render();
    });

    backdrop.querySelector("#rd-log-send").addEventListener("click", () => {
      if (alreadySent) {
        sentClickCount += 1;
        if (sentClickCount >= 3) showToast("You can delete sends in the climbing log", { small: true });
        return;
      }
      openLogSendSheet(routeId, label, {
        onLogged: () => { onChanged?.(); close(); }, // logging a send also closes the route drawer
      });
    });
  }

  // Fix a route's color (tape color on rope), hold type and, on rope, climb types, name and setter after it was posted.
  function openAdjustPopup(route, rope) {
    let color = route.holdColor, holdType = route.holdType;
    const types = new Set(route.climbTypes || []);
    const popup = document.createElement("div");
    popup.className = "mini-popup-backdrop";
    document.body.appendChild(popup);
    const closePopup = () => dismissOverlay(popup);
    popup.innerHTML = `
      <form class="mini-popup" role="dialog" aria-modal="true" aria-label="Adjust route" style="max-height:90vh;overflow-y:auto;">
        <div class="mini-popup-title">Adjust Route</div>
        <div class="field"><label>${rope ? "Tape" : "Hold"} Color</label>
          <div class="chip-row">${HOLD_COLORS.map((c) => `<button type="button" class="chip color-chip ${color === c ? "active" : ""}" data-color="${c}" style="background:${HOLD_COLOR_HEX[c]};color:${HOLD_COLOR_TEXT[c]};">${c}</button>`).join("")}</div>
        </div>
        <div class="field"><label>Hold Type</label>
          <div class="chip-row">${HOLD_TYPES.map((t) => `<button type="button" class="chip ${holdType === t ? "active" : ""}" data-holdtype="${t}">${t}</button>`).join("")}</div>
        </div>
        ${rope ? `
        <div class="field"><label>Type of Climb</label>
          <div class="chip-row">${CLIMB_TYPES.map((t) => `<button type="button" class="chip ${types.has(t.id) ? "active" : ""}" data-climbtype="${t.id}" aria-pressed="${types.has(t.id)}">${t.label}</button>`).join("")}</div>
        </div>
        <div class="field"><label for="ra-title">Route Name</label><input id="ra-title" maxlength="60" value="${escapeHtml(route.routeTitle || "")}" autocomplete="off"/></div>
        <div class="field"><label for="ra-initials">Setter Initials</label><input id="ra-initials" maxlength="4" value="${escapeHtml(route.setterInitials || "")}" autocomplete="off" style="text-transform:uppercase;"/></div>` : ""}
        <button class="btn btn-primary btn-block" type="submit">Save</button>
        <button class="btn btn-ghost btn-block" type="button" id="ra-cancel">Cancel</button>
      </form>`;
    popup.addEventListener("click", (e) => { if (e.target === popup) closePopup(); });
    popup.querySelector("#ra-cancel").addEventListener("click", closePopup);
    const pick = (attr, set) => popup.querySelectorAll(`[${attr}]`).forEach((b) => b.addEventListener("click", () => {
      set(b.getAttribute(attr));
      popup.querySelectorAll(`[${attr}]`).forEach((o) => o.classList.toggle("active", o === b));
    }));
    pick("data-color", (c) => { color = c; });
    pick("data-holdtype", (t) => { holdType = t; });
    popup.querySelectorAll("[data-climbtype]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.climbtype;
      types.has(id) ? types.delete(id) : types.add(id);
      b.classList.toggle("active", types.has(id));
      b.setAttribute("aria-pressed", String(types.has(id)));
    }));
    popup.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await updateRoute(routeId, {
          holdColor: color, holdType, holdTypes: [holdType],
          ...(rope ? {
            climbTypes: CLIMB_TYPES.map((t) => t.id).filter((id) => types.has(id)),
            routeTitle: popup.querySelector("#ra-title").value.trim(),
            setterInitials: popup.querySelector("#ra-initials").value.trim(),
          } : {}),
        });
      } catch (err) { showToast(err.message); return; }
      closePopup();
      onChanged?.();
      render();
    });
  }

  function openGradeDistributionPopup(hasEstimates, gradeDistribution, discipline) {
    const popup = document.createElement("div");
    popup.className = "mini-popup-backdrop";
    document.body.appendChild(popup);
    function closePopup() { dismissOverlay(popup); }

    popup.innerHTML = `
      <div class="mini-popup" role="dialog" aria-modal="true" aria-label="Grade distribution">
        <div class="mini-popup-title">Grade Distribution</div>
        ${hasEstimates ? `<div class="chart-box"><canvas id="rd-radar-popup"></canvas></div>` : `<div class="empty-state" style="padding:16px;"><div>No community estimate yet</div></div>`}
        <button class="btn btn-ghost btn-block" id="rd-dist-close">Close</button>
      </div>
    `;
    popup.addEventListener("click", (e) => { if (e.target === popup) closePopup(); });
    popup.querySelector("#rd-dist-close").addEventListener("click", closePopup);

    if (hasEstimates) {
      if (discipline === "rope") {
        // 21 steps (5.7- ... 5.13+) is too many spokes for a radar, so fold the
        // -/neither/+ steps of each base grade into one.
        const folded = ROPE_BASE_GRADES.map((_, i) => gradeDistribution.slice(i * 3, i * 3 + 3).reduce((a, b) => a + b, 0));
        renderRadarChart(popup.querySelector("#rd-radar-popup"), ROPE_BASE_GRADES.map((b) => `5.${b}`), folded);
      } else {
        renderRadarChart(popup.querySelector("#rd-radar-popup"), gradeDistribution.map((_, g) => gradeScaleLabel(g)), gradeDistribution);
      }
    }
  }

  function tagRow(t) {
    return `<span class="chip">${escapeHtml(t.name)}</span>`;
  }

  render();
}
