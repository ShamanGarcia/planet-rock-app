import { useEffect, useRef, useState } from "react";
import { BarChart } from "@mui/x-charts/BarChart";
import { LineChart } from "@mui/x-charts/LineChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { RadarChart as MuiRadarChart } from "@mui/x-charts/RadarChart";
import { ScatterChart as MuiScatterChart } from "@mui/x-charts/ScatterChart";
import { MAGMA_11 } from "@legacy/data/constants.js";
import { clamp } from "@legacy/utils.js";

// Chart wrappers (MUI X Charts): same exports and looks the log, stats and route sheet already use.
// Colors for text and grid come from the MUI theme in main.tsx, so they follow light/dark.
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

export function RadarChart({ labels, data }: { labels: string[]; data: number[] }) {
  // Fixed 0..max domain so a value of 0 sits at the centre and adds no colour; marks off so 0s don't leave dots there.
  const max = Math.max(...data, 1);
  return <MuiRadarChart series={[{ data, fillArea: true, hideMark: true, color: ACCENT }]} radar={{ metrics: labels.map((name) => ({ name, min: 0, max })) }} hideLegend />;
}

// One data series drawn as a bar, radar or pie; `solid` bars use the accent, else shades per bar.
export function SeriesChart({ mode, labels, data, solid }: { mode: ChartMode; labels: string[]; data: number[]; solid?: boolean }) {
  if (mode === "radar") return <RadarChart labels={labels} data={data} />;
  if (mode === "pie") {
    const keep = data.map((_, i) => i).filter((i) => data[i] > 0);
    const shades = shadesOf(ACCENT, Math.max(keep.length, 1));
    return <PieChart series={[{ data: keep.map((i, k) => ({ id: i, value: data[i], label: labels[i], color: shades[k] })), paddingAngle: 1, cornerRadius: 3 }]} />;
  }
  return <FittedBars labels={labels} data={data} solid={solid} />;
}

// Categorical bars: every bar gets its own label underneath, so only as many bars as fit the width are drawn
// (empty bars at either end go first, then the tail). Long labels are tilted so the bars can stay narrow.
function FittedBars({ labels, data, solid }: { labels: string[]; data: number[]; solid?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const longest = Math.max(...labels.map((l) => l.length), 1);
  const tilt = longest > 5;
  const slot = tilt ? 28 : Math.max(34, longest * 7 + 10);
  const fit = w ? Math.max(1, Math.floor((w - 60) / slot)) : labels.length;
  const first = Math.max(0, data.findIndex((v) => v > 0));
  const last = data.length - 1 - [...data].reverse().findIndex((v) => v > 0);
  const [a, b] = labels.length > fit && last >= first ? [first, last + 1] : [0, labels.length];
  const ls = labels.slice(a, b).slice(0, fit), ds = data.slice(a, b).slice(0, fit);
  return (
    <div ref={box} style={{ width: "100%", height: "100%" }}>
      <BarChart
        xAxis={[{
          scaleType: "band", data: ls, height: tilt ? 70 : 34, tickLabelInterval: () => true,
          tickLabelStyle: tilt ? { angle: -40, textAnchor: "end", fontSize: 11 } : { fontSize: 11 },
          ...(solid ? {} : { colorMap: { type: "ordinal" as const, values: ls, colors: shadesOf(ACCENT, ls.length) } }),
        }]}
        yAxis={[{ min: 0, max: Math.max(...ds, 1), tickMinStep: 1 }]}
        series={[{ data: ds, color: ACCENT }]}
        borderRadius={5}
        hideLegend
      />
    </div>
  );
}

export function TimeChart({ labels, data }: { labels: string[]; data: number[] }) {
  return <LineChart xAxis={[{ scaleType: "point", data: labels }]} yAxis={[{ min: 0 }]} series={[{ data, area: true, curve: "monotoneX", color: "#43a047" }]} hideLegend />;
}

// Every send as a dot: time across, grade up, magma-colored by grade (pale = easiest, black = hardest).
export function ScatterChart({ points, maxGrade, gradeLabel, rope }: { points: { x: number; y: number }[]; maxGrade: number; gradeLabel: (g: number) => string; rope: boolean }) {
  const xs = points.map((p) => p.x);
  const pad = Math.max((Math.max(...xs) - Math.min(...xs)) * 0.05, 86400000);
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
  const color = (g: number) => MAGMA_11[clamp(Math.round(10 - (g * 10) / maxGrade), 0, 10)] as string;
  // one series per grade so each gets its own magma color
  const byGrade = new Map<number, { x: number; y: number; id: number }[]>();
  points.forEach((p, i) => byGrade.set(p.y, [...(byGrade.get(p.y) || []), { ...p, id: i }]));
  const ticks = Array.from({ length: maxGrade + 1 }, (_, g) => g).filter((g) => !rope || g % 3 === 1);
  return (
    <MuiScatterChart
      series={[...byGrade].map(([g, data]) => ({ data, color: color(g), markerSize: 5, label: gradeLabel(g), valueFormatter: (v: { x: number; y: number } | null) => (v ? `${gradeLabel(v.y)} · ${day(v.x)}` : "") }))}
      xAxis={[{ min: Math.min(...xs) - pad, max: Math.max(...xs) + pad, tickNumber: 6, valueFormatter: (v: number) => day(v) }]}
      yAxis={[{ min: -1, max: maxGrade + 1, tickInterval: ticks, valueFormatter: (v: number) => gradeLabel(v) }]}
      hideLegend
    />
  );
}
