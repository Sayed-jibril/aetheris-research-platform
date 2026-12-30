"use client";

import React, { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { ChartSpec } from "@/lib/types";

export function ModernChart({ chart }: { chart: ChartSpec }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const w = 640;
  const h = 280;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 46;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const yNums = useMemo(() => chart.y.map((v) => Number(v) || 0), [chart.y]);
  const rawMaxY = Math.max(...yNums, 1);
  const rawMinY = chart.type === "bar" ? Math.min(...yNums, 0) : (yNums.length ? Math.min(...yNums) : 0);
  const yPad = chart.type === "bar" ? 0 : (rawMaxY - rawMinY) * 0.08 || 1;
  const maxY = rawMaxY + yPad;
  const minY = chart.type === "bar" ? rawMinY : rawMinY - yPad;
  const spanY = maxY - minY || 1;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minY + t * spanY);

  // Auto-fit X-axis domain to [minX - pad, maxX + pad] for scatter plots
  const xNums = useMemo(() => chart.x.slice(0, 500).map((v) => Number(v) || 0), [chart.x]);
  const rawMinX = xNums.length ? Math.min(...xNums) : 0;
  const rawMaxX = xNums.length ? Math.max(...xNums) : 1;
  const xPad = (rawMaxX - rawMinX) * 0.06 || 1;
  const minX = rawMinX - xPad;
  const maxX = rawMaxX + xPad;
  const spanX = maxX - minX || 1;
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minX + t * spanX);

  const trendline = useMemo(() => {
    if (chart.type === "bar" || xNums.length < 3) return null;
    const ys = yNums.slice(0, xNums.length);
    const n = xNums.length;
    const mx = xNums.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    const num = xNums.reduce((acc, x, i) => acc + (x - mx) * (ys[i] - my), 0);
    const den = xNums.reduce((acc, x) => acc + (x - mx) ** 2, 0);
    if (!den) return null;
    const slope = num / den;
    const intercept = my - slope * mx;
    return {
      x1: rawMinX,
      x2: rawMaxX,
      y1: slope * rawMinX + intercept,
      y2: slope * rawMaxX + intercept,
    };
  }, [chart.type, xNums, yNums, rawMinX, rawMaxX]);

  const downloadSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${chart.title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="rounded-2xl border p-4 sm:p-5 space-y-3"
      style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-semibold">{chart.title}</h4>
          {hoveredIdx !== null && (
            <div className="mt-1 inline-flex items-center gap-2 rounded-md border px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
              <span style={{ color: "var(--text-muted)" }}>{chart.x_label}:</span>
              <span className="font-mono-code font-semibold">{String(chart.x[hoveredIdx])}</span>
              <span style={{ color: "var(--border-strong)" }}>|</span>
              <span style={{ color: "var(--text-muted)" }}>{chart.y_label}:</span>
              <span className="font-mono-code font-semibold" style={{ color: "var(--accent-text)" }}>
                {Math.round((yNums[hoveredIdx] ?? 0) * 1000) / 1000}
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={downloadSvg}
          className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:opacity-80"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <Download className="h-3 w-3" /> SVG
        </button>
      </div>

      <svg ref={svgRef} viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible">
        <defs>
          <linearGradient id="aetherisBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.95" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.45" />
          </linearGradient>
        </defs>

        {yTicks.map((val, i) => {
          const y = padT + plotH - ((val - minY) / spanY) * plotH;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="currentColor"
                strokeOpacity={i === 0 ? 0.25 : 0.1}
                strokeDasharray={i === 0 ? undefined : "4 4"}
              />
              <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="10" fill="currentColor" opacity={0.7}>
                {Math.abs(val) >= 100 ? Math.round(val) : Math.round(val * 100) / 100}
              </text>
            </g>
          );
        })}

        {chart.type === "bar" &&
          chart.x.slice(0, 14).map((label, idx) => {
            const count = Math.min(chart.x.length, 14);
            const slotW = plotW / count;
            const bw = Math.min(54, Math.max(14, slotW * 0.58));
            const x = padL + idx * slotW + (slotW - bw) / 2;
            const val = yNums[idx] ?? 0;
            const barH = Math.max(3, ((val - minY) / spanY) * plotH);
            const y = padT + plotH - barH;
            const isHov = hoveredIdx === idx;
            return (
              <g key={idx} onMouseEnter={() => setHoveredIdx(idx)} onMouseLeave={() => setHoveredIdx(null)} className="cursor-pointer">
                <rect
                  x={x}
                  y={y}
                  width={bw}
                  height={barH}
                  rx={6}
                  fill="url(#aetherisBarGrad)"
                  opacity={hoveredIdx === null || isHov ? 1 : 0.55}
                  stroke={isHov ? "var(--text-primary)" : "none"}
                  strokeWidth={1.5}
                />
                <text x={x + bw / 2} y={y - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="currentColor" opacity={isHov ? 1 : 0.85}>
                  {Math.round(val * 100) / 100}
                </text>
                <text x={x + bw / 2} y={padT + plotH + 18} textAnchor="middle" fontSize="10" fill="currentColor" opacity={0.78}>
                  {String(label).slice(0, 15)}
                </text>
              </g>
            );
          })}

        {chart.type !== "bar" && (
          <>
            {xTicks.map((val, i) => {
              const cx = padL + ((val - minX) / spanX) * plotW;
              return (
                <g key={i}>
                  <line x1={cx} y1={padT} x2={cx} y2={padT + plotH} stroke="currentColor" strokeOpacity={0.07} strokeDasharray="4 4" />
                  <text x={cx} y={padT + plotH + 18} textAnchor="middle" fontSize="10" fill="currentColor" opacity={0.7}>
                    {Math.abs(val) >= 100 ? Math.round(val) : Math.round(val * 10) / 10}
                  </text>
                </g>
              );
            })}
            {trendline && (
              <line
                x1={padL + ((trendline.x1 - minX) / spanX) * plotW}
                y1={padT + plotH - ((trendline.y1 - minY) / spanY) * plotH}
                x2={padL + ((trendline.x2 - minX) / spanX) * plotW}
                y2={padT + plotH - ((trendline.y2 - minY) / spanY) * plotH}
                stroke="var(--amber)"
                strokeWidth={2}
                strokeDasharray="6 4"
                opacity={0.85}
              />
            )}
            {xNums.map((xv, idx) => {
              const cx = padL + ((xv - minX) / spanX) * plotW;
              const cy = padT + plotH - (((yNums[idx] ?? 0) - minY) / spanY) * plotH;
              const isHov = hoveredIdx === idx;
              return (
                <circle
                  key={idx}
                  cx={cx}
                  cy={cy}
                  r={isHov ? 6.5 : 4.2}
                  fill="var(--accent)"
                  fillOpacity={isHov ? 1 : 0.78}
                  stroke="var(--bg-surface)"
                  strokeWidth={1.5}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer transition-all"
                />
              );
            })}
          </>
        )}

        <text x={padL + plotW / 2} y={h - 4} textAnchor="middle" fontSize="10" fontWeight="500" fill="currentColor" opacity={0.65}>
          {chart.x_label}
        </text>
        {chart.y_label && (
          <text
            x={14}
            y={padT + plotH / 2}
            textAnchor="middle"
            fontSize="10"
            fontWeight="500"
            fill="currentColor"
            opacity={0.65}
            transform={`rotate(-90 14 ${padT + plotH / 2})`}
          >
            {chart.y_label}
          </text>
        )}
      </svg>
    </div>
  );
}
