// Thin wrappers around the globally-loaded Chart.js UMD build (see
// index.html). Each render function destroys any prior instance attached to
// the canvas so re-renders (e.g. after a new vote) don't leak chart objects.

import { getAccent } from "../accent.js";
import { MAGMA_11 } from "../data/constants.js";

// Canvas text doesn't inherit page CSS fonts, so Chart.js needs this set once.
Chart.defaults.font.family = "W95FA, sans-serif";

// Generates `n` distinguishable shades of a base hex color by lerping from a
// light tint toward white down to a dark shade toward black. Used instead of
// a fixed palette because the category count varies per chart (areas, tags).
export function shadesOf(hex, n) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lightMix = (c) => Math.round(c + (255 - c) * 0.7);
  const darkMix = (c) => Math.round(c * 0.45);
  const light = [lightMix(r), lightMix(g), lightMix(b)];
  const dark = [darkMix(r), darkMix(g), darkMix(b)];
  if (n <= 1) return [hex];
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const mix = (a, bch) => Math.round(a + (bch - a) * t);
    return `rgb(${mix(light[0], dark[0])},${mix(light[1], dark[1])},${mix(light[2], dark[2])})`;
  });
}

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

function mount(canvas, config) {
  if (canvas._chartInstance) canvas._chartInstance.destroy();
  canvas._chartInstance = new Chart(canvas.getContext("2d"), config);
  return canvas._chartInstance;
}

export function renderPieChart(canvas, labels, data, colors) {
  return mount(canvas, {
    type: "pie",
    data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: "#fff" }] },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { position: "right", labels: { boxWidth: 11, font: { size: 11 } } } },
    },
  });
}

// `color` must be a 6-digit hex — the fill appends an alpha byte to it.
export function renderRadarChart(canvas, labels, data, color = getAccent()) {
  return mount(canvas, {
    type: "radar",
    data: {
      labels,
      datasets: [{ data, borderColor: color, backgroundColor: color + "33", pointBackgroundColor: color, pointRadius: 3, borderWidth: 2 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        r: {
          beginAtZero: true,
          ticks: { precision: 0, font: { size: 10 }, backdropColor: "transparent" },
          pointLabels: { font: { size: 11 } },
        },
      },
    },
  });
}

export function renderBarChart(canvas, labels, data, color = getAccent()) {
  return mount(canvas, {
    type: "bar",
    data: { labels, datasets: [{ data, backgroundColor: color, borderRadius: 5, maxBarThickness: 34 }] },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 } } },
        y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: "#eee" } },
      },
    },
  });
}

// Every logged send as a dot: x = when, y = grade, filled with the magma color for that grade
// (pale = easiest, black = hardest). points: [{ x: ms, y: grade }]; gradeLabel(y) names a grade.
export function renderScatterChart(canvas, points, { maxGrade, gradeLabel, rope }) {
  const color = (g) => MAGMA_11[clamp(Math.round(10 - (g * 10) / maxGrade), 0, 10)];
  const xs = points.map((p) => p.x);
  const pad = Math.max((Math.max(...xs) - Math.min(...xs)) * 0.05, 86400000); // keep the edge dots whole
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
  return mount(canvas, {
    type: "scatter",
    data: { datasets: [{ data: points, pointRadius: 5, pointHoverRadius: 7, pointBackgroundColor: points.map((p) => color(p.y)), pointBorderColor: "#8a8a8a", pointBorderWidth: 1 }] },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${gradeLabel(c.parsed.y)} · ${day(c.parsed.x)}` } } },
      scales: {
        x: { type: "linear", min: Math.min(...xs) - pad, max: Math.max(...xs) + pad, grid: { display: false }, ticks: { maxTicksLimit: 6, font: { size: 11 }, callback: (v) => day(v) } },
        y: {
          min: -1, max: maxGrade + 1, grid: { color: "#eee" }, // a grade of room either side so edge dots aren't cut off
          ticks: { stepSize: 1, font: { size: 11 }, callback: (v) => (v < 0 || v > maxGrade || (rope && v % 3 !== 1) ? "" : gradeLabel(v)) },
        },
      },
    },
  });
}

export function renderLineChart(canvas, labels, data, color = getAccent()) {
  return mount(canvas, {
    type: "line",
    data: {
      labels,
      // monotone: smoothing never overshoots, so flat stretches don't draw fake dips
      datasets: [{ data, borderColor: color, backgroundColor: color + "33", fill: true, cubicInterpolationMode: "monotone", pointRadius: 3 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 } } },
        y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid: { color: "#eee" } },
      },
    },
  });
}
