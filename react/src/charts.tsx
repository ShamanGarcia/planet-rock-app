import "chart.js/auto"; // registers every chart type; the beta isn't size-tuned yet
import { Bar, Line, Pie, Radar, Scatter } from "react-chartjs-2";
import { MAGMA_11 } from "@legacy/data/constants.js";
import { clamp } from "@legacy/utils.js";

// Chart wrappers: same looks as js/components/charts.js, as React components.
export const ACCENT = "#BF2C37";
export type ChartMode = "bar" | "radar" | "pie";
export const NEXT_MODE: Record<ChartMode, ChartMode> = { bar: "radar", radar: "pie", pie: "bar" };

// n distinguishable shades of a base hex: a light tint down to a dark shade.
export function shadesOf(hex: string, n: number) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if (n <= 1) return [hex];
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const mix = (c: number) => { const light = Math.round(c + (255 - c) * 0.7), dark = Math.round(c * 0.45); return Math.round(light + (dark - light) * t); };
    return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
  });
}

const grid = { color: "rgba(128, 128, 128, .25)" };

export function RadarChart({ labels, data }: { labels: string[]; data: number[] }) {
  return <Radar data={{ labels, datasets: [{ data, borderColor: ACCENT, backgroundColor: ACCENT + "33", pointBackgroundColor: ACCENT, pointRadius: 3, borderWidth: 2 }] }}
    options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { r: { beginAtZero: true, ticks: { precision: 0, font: { size: 10 }, backdropColor: "transparent" }, pointLabels: { font: { size: 11 } } } } }} />;
}

// One data series drawn as a bar, radar or pie; `solid` bars use the accent, else shades per bar.
export function SeriesChart({ mode, labels, data, solid }: { mode: ChartMode; labels: string[]; data: number[]; solid?: boolean }) {
  if (mode === "radar") return <RadarChart labels={labels} data={data} />;
  if (mode === "pie") {
    const keep = data.map((_, i) => i).filter((i) => data[i] > 0);
    return <Pie data={{ labels: keep.map((i) => labels[i]), datasets: [{ data: keep.map((i) => data[i]), backgroundColor: shadesOf(ACCENT, Math.max(keep.length, 1)), borderWidth: 2, borderColor: "#fff" }] }}
      options={{ maintainAspectRatio: false, plugins: { legend: { position: "right", labels: { boxWidth: 11, font: { size: 11 } } } } }} />;
  }
  return <Bar data={{ labels, datasets: [{ data, backgroundColor: solid ? ACCENT : shadesOf(ACCENT, labels.length), borderRadius: 5, maxBarThickness: 34 }] }}
    options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid } } }} />;
}

export function TimeChart({ labels, data }: { labels: string[]; data: number[] }) {
  const c = "#43a047";
  return <Line data={{ labels, datasets: [{ data, borderColor: c, backgroundColor: c + "33", fill: true, cubicInterpolationMode: "monotone", pointRadius: 3 }] }}
    options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 11 } } }, y: { beginAtZero: true, ticks: { precision: 0, font: { size: 11 } }, grid } } }} />;
}

// Every send as a dot: time across, grade up, magma-colored by grade (pale = easiest, black = hardest).
export function ScatterChart({ points, maxGrade, gradeLabel, rope }: { points: { x: number; y: number }[]; maxGrade: number; gradeLabel: (g: number) => string; rope: boolean }) {
  const xs = points.map((p) => p.x);
  const pad = Math.max((Math.max(...xs) - Math.min(...xs)) * 0.05, 86400000);
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
  const color = (g: number) => MAGMA_11[clamp(Math.round(10 - (g * 10) / maxGrade), 0, 10)];
  return <Scatter data={{ datasets: [{ data: points, pointRadius: 5, pointHoverRadius: 7, pointBackgroundColor: points.map((p) => color(p.y)), pointBorderColor: "#8a8a8a", pointBorderWidth: 1 }] }}
    options={{
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${gradeLabel(c.parsed.y as number)} · ${day(c.parsed.x as number)}` } } },
      scales: {
        x: { type: "linear", min: Math.min(...xs) - pad, max: Math.max(...xs) + pad, grid: { display: false }, ticks: { maxTicksLimit: 6, font: { size: 11 }, callback: (v) => day(Number(v)) } },
        y: { min: -1, max: maxGrade + 1, grid, ticks: { stepSize: 1, font: { size: 11 }, callback: (v) => { const n = Number(v); return n < 0 || n > maxGrade || (rope && n % 3 !== 1) ? "" : gradeLabel(n); } } },
      },
    }} />;
}
