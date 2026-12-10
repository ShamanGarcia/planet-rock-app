// Sliding highlight for every segmented toggle (.mode-toggle, .view-toggle).
// A pill sits behind the buttons and glides to the active one. Many views rebuild their
// toggle's HTML on each click, so the last pill position is remembered per toggle and the
// new pill starts there, then slides to its new spot.
const SEL = ".mode-toggle, .view-toggle";
const last = new Map(); // toggle key -> {left, width}
const ro = new ResizeObserver((es) => es.forEach((e) => place(e.target, false)));
let queued = false;

const keyOf = (t) => [...t.children].filter((b) => b.tagName === "BUTTON").map((b) => b.textContent.trim().split("\n")[0]).join("|");

function place(t, animate) {
  const pill = t.querySelector(":scope > .tg-pill");
  const btn = t.querySelector(":scope > button.active");
  if (!pill) return;
  if (!btn || !btn.offsetWidth) { pill.style.opacity = "0"; return; }
  const key = keyOf(t);
  const prev = last.get(key);
  const next = { left: btn.offsetLeft, width: btn.offsetWidth };
  if (animate && prev && (prev.left !== next.left || prev.width !== next.width)) {
    pill.style.transition = "none";
    pill.style.left = prev.left + "px"; pill.style.width = prev.width + "px";
    pill.getBoundingClientRect(); // commit the start position
  }
  pill.style.transition = "";
  pill.style.opacity = "1";
  pill.style.left = next.left + "px"; pill.style.width = next.width + "px";
  last.set(key, next);
}

function scan() {
  queued = false;
  document.querySelectorAll(SEL).forEach((t) => {
    if (!t.querySelector(":scope > button")) return;
    let fresh = false;
    if (!t.querySelector(":scope > .tg-pill")) {
      const pill = document.createElement("span");
      pill.className = "tg-pill"; pill.setAttribute("aria-hidden", "true");
      t.prepend(pill); ro.observe(t); fresh = true;
    }
    t.classList.add("has-pill");
    place(t, fresh || t._active !== t.querySelector(":scope > button.active"));
    t._active = t.querySelector(":scope > button.active");
  });
}

const queue = () => { if (!queued) { queued = true; setTimeout(scan, 0); } };
new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
queue();
