// Grade text for map markers drawn as SVG strokes instead of font text, so it stays sharp
// under the map's zoom/scale transforms. One <g> per grade (V0..V11+, 5.7-..5.14+) lives in a
// hidden sprite; an estimate ("V5.6?") reuses the V5 group plus single-glyph groups (".", "6", "?").
// Each glyph is drawn in a 10-unit-tall box with its own side padding, so groups just butt together.

const G = {
  "0": [6, "M3 1C1.3 1 1 3 1 5S1.3 9 3 9S5 7 5 5S4.7 1 3 1Z"],
  "1": [6, "M1.5 3L3.2 1V9"],
  "2": [6, "M1 2.6C1 1.4 2 1 3 1S5 1.6 5 2.8C5 4.5 1 6.5 1 9H5"],
  "3": [6, "M1 1.5H5L2.8 4.6C4.2 4.6 5 5.6 5 6.8S4 9 3 9S1.2 8.6 1 7.5"],
  "4": [6, "M4 9V1L1 6.5H5.2"],
  "5": [6, "M4.8 1H1.5L1.2 4.6C1.6 4.2 2.2 4 3 4C4.2 4 5 4.9 5 6.5S4.2 9 3 9S1.3 8.5 1 7.6"],
  "6": [6, "M4.6 1.8C4 1.2 3.5 1 3 1C1.7 1 1 3 1 6S1.7 9 3 9S5 8 5 6.4S4.2 4.2 3 4.2S1 5 1 6"],
  "7": [6, "M1 1H5L2.6 9"],
  "8": [6, "M3 1C1.8 1 1.2 1.7 1.2 2.6S2 4.2 3 4.8C4 5.4 4.8 6 4.8 7S4 9 3 9S1.2 8.3 1.2 7S2 5.4 3 4.8C4 4.2 4.8 3.6 4.8 2.6S4.2 1 3 1Z"],
  "9": [6, "M1.4 8.2C2 8.8 2.5 9 3 9C4.3 9 5 7 5 4S4.3 1 3 1S1 2 1 3.6S1.8 5.8 3 5.8S5 5 5 4"],
  "V": [7, "M0.9 1L3.5 9L6.1 1"],
  ".": [2.6, "M1.3 8.8h0"],
  "+": [6, "M1 5H5M3 3V7"],
  "-": [6, "M1 5H5"],
  "?": [6, "M1 2.6C1 1.4 2 1 3 1S5 1.8 5 2.8S3 4.8 3 6.2M3 8.8h0"],
};

const ID = { ".": "_", "+": "p", "-": "m", "?": "q" };
const idOf = (s) => "gi-" + [...s].map((c) => ID[c] || c).join("");

// Every grade a route can be given, as gradeScaleLabel() writes it.
const LABELS = [
  ...Array.from({ length: 12 }, (_, i) => `V${i}`), "V11+",
  ...[7, 8, 9, 10, 11, 12, 13, 14].flatMap((b) => ["-", "", "+"].map((m) => `5.${b}${m}`)),
];

const WIDTH = {}; // text -> drawn width, for single glyphs and whole grades
let spriteReady = false;

function build(text) {
  let x = 0, paths = "";
  for (const ch of text) {
    paths += `<path d="${G[ch][1]}" transform="translate(${+x.toFixed(2)})"/>`;
    x += G[ch][0];
  }
  WIDTH[text] = +x.toFixed(2);
  return `<g id="${idOf(text)}">${paths}</g>`;
}

function ensureSprite() {
  if (spriteReady) return;
  const defs = [...Object.keys(G), ...LABELS].map(build).join("");
  document.body.insertAdjacentHTML("beforeend",
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs}</defs></svg>`);
  spriteReady = true;
}

// text: "V5", "5.10+", "V5.6?" (estimate), "?", or digits ("12" finishes). Returns an inline <svg>.
export function gradeIconHTML(text) {
  ensureSprite();
  const parts = (String(text).match(/V\d+\+?|5\.\d+[+-]?|./g) || []).flatMap((p) => (WIDTH[p] ? [p] : [...p]));
  let x = 0, uses = "";
  for (const p of parts) {
    if (!WIDTH[p]) continue;
    uses += `<use href="#${idOf(p)}" x="${+x.toFixed(2)}"/>`;
    x += WIDTH[p];
  }
  return `<svg class="gi" viewBox="0 0 ${+x.toFixed(2)} 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${uses}</svg>`;
}
