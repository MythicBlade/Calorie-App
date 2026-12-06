"use client";

import React, { useId, useMemo, useState } from "react";
import { lbsToKg } from "@/lib/adaptive-engine";
import { formatShortDate } from "@/lib/date";
import { clamp, round1 } from "@/lib/nutrition";
import type { TrendPoint, WeightUnit } from "@/lib/types";

type TimeRange = "14" | "30" | "90" | "all";

interface WeightChartProps {
  points: TrendPoint[];
  unit: WeightUnit;
  goalWeightLbs: number | null;
}

export function WeightChart({
  points,
  unit,
  goalWeightLbs,
}: WeightChartProps) {
  const [range, setRange] = useState<TimeRange>("30");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  const visiblePoints = useMemo(() => {
    if (range === "all") return points;
    const n = Number(range);
    return points.slice(-n);
  }, [points, range]);

  const safeHoverIdx =
    hoverIdx !== null && hoverIdx < visiblePoints.length ? hoverIdx : null;

  const chartStats = useMemo(() => {
    if (visiblePoints.length === 0) return null;
    const toDisplay = (lbs: number) => (unit === "kg" ? lbsToKg(lbs) : lbs);

    // Evaluate goal-line inclusion in canonical lbs against [minLbs, maxLbs]
    const rawLbsValues: number[] = [];
    for (const p of visiblePoints) {
      rawLbsValues.push(p.trend_weight_lbs);
      if (p.scale_weight_lbs !== null) {
        rawLbsValues.push(p.scale_weight_lbs);
      }
    }
    const minLbs = Math.min(...rawLbsValues);
    const maxLbs = Math.max(...rawLbsValues);
    const includeGoal =
      goalWeightLbs !== null &&
      goalWeightLbs >= minLbs - Math.max(12, (maxLbs - minLbs) * 2.5) &&
      goalWeightLbs <= maxLbs + Math.max(12, (maxLbs - minLbs) * 2.5);

    const values = rawLbsValues.map(toDisplay);
    const goalConv = goalWeightLbs !== null ? toDisplay(goalWeightLbs) : null;
    if (includeGoal && goalConv !== null) {
      values.push(goalConv);
    }

    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const minPad = unit === "kg" ? 0.4 : 0.8;
    const pad = Math.max(minPad, (rawMax - rawMin) * 0.16);
    const yMin = rawMin - pad;
    const yMax = rawMax + pad;
    const ySpan = Math.max(1, yMax - yMin);

    const W = 540;
    const H = 210;
    const PAD_L = 48;
    const PAD_R = 14;
    const PAD_T = 16;
    const PAD_B = 28;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;

    const getX = (i: number) =>
      visiblePoints.length === 1
        ? PAD_L + plotW / 2
        : PAD_L + (i / (visiblePoints.length - 1)) * plotW;

    const getY = (val: number) => PAD_T + ((yMax - val) / ySpan) * plotH;

    const trendPath = visiblePoints
      .map((p, i) => {
        const x = getX(i).toFixed(1);
        const y = getY(toDisplay(p.trend_weight_lbs)).toFixed(1);
        return `${i === 0 ? "M" : "L"} ${x} ${y}`;
      })
      .join(" ");

    const areaPath =
      visiblePoints.length > 1
        ? `${trendPath} L ${getX(visiblePoints.length - 1).toFixed(1)} ${(
            PAD_T + plotH
          ).toFixed(1)} L ${getX(0).toFixed(1)} ${(PAD_T + plotH).toFixed(1)} Z`
        : "";

    const scaleDots = visiblePoints
      .map((p, i) =>
        p.scale_weight_lbs !== null
          ? {
              idx: i,
              x: getX(i),
              y: getY(toDisplay(p.scale_weight_lbs)),
            }
          : null
      )
      .filter((d): d is NonNullable<typeof d> => d !== null);

    const scaleConnectPath = scaleDots
      .map(
        (d, idx) =>
          `${idx === 0 ? "M" : "L"} ${d.x.toFixed(1)} ${d.y.toFixed(1)}`
      )
      .join(" ");

    const yTicks = [0, 0.5, 1].map((t) => {
      const val = yMin + t * ySpan;
      return {
        val: round1(val),
        y: getY(val),
      };
    });

    const xTickIndices =
      visiblePoints.length <= 2
        ? visiblePoints.map((_, i) => i)
        : [
            0,
            Math.floor((visiblePoints.length - 1) / 2),
            visiblePoints.length - 1,
          ];

    const goalY =
      includeGoal && goalConv !== null && goalConv >= yMin && goalConv <= yMax
        ? getY(goalConv)
        : null;

    return {
      W,
      H,
      PAD_L,
      PAD_R,
      PAD_T,
      plotW,
      plotH,
      trendPath,
      areaPath,
      scaleDots,
      scaleConnectPath,
      yTicks,
      xTickIndices,
      getX,
      getY,
      goalY,
      goalConv,
      toDisplay,
    };
  }, [visiblePoints, goalWeightLbs, unit]);

  const activePoint =
    safeHoverIdx !== null && visiblePoints[safeHoverIdx]
      ? visiblePoints[safeHoverIdx]
      : visiblePoints[visiblePoints.length - 1] ?? null;

  const displayActiveWeight = (lbs: number | null) => {
    if (lbs === null) return "—";
    return `${unit === "kg" ? lbsToKg(lbs) : lbs} ${unit}`;
  };

  const handlePointerScrub = (clientX: number, svgEl: SVGSVGElement) => {
    if (!chartStats || visiblePoints.length === 0) return;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * chartStats.W;
    const frac = clamp(
      (svgX - chartStats.PAD_L) / Math.max(1, chartStats.plotW),
      0,
      1
    );
    const idx = Math.round(frac * Math.max(0, visiblePoints.length - 1));
    setHoverIdx(idx);
  };

  return (
    <section className="card" aria-label="Weight and trend chart">
      <div
        className="row-between"
        style={{ marginBottom: 12, flexWrap: "wrap", gap: 8 }}
      >
        <div>
          <h2 className="section-title">Scale vs. Trend Weight</h2>
          <div className="subtle-text">
            Dots show raw scale weigh-ins; solid curve is 10-day EMA trend.
          </div>
        </div>
        <div className="row-wrap" style={{ gap: 4 }}>
          {(["14", "30", "90", "all"] as TimeRange[]).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              className={`pill-btn ${range === r ? "active" : ""}`}
              style={{ minHeight: 28, padding: "0 10px", fontSize: "0.75rem" }}
              onClick={() => {
                setRange(r);
                setHoverIdx(null);
              }}
            >
              {r === "all" ? "All" : `${r}D`}
            </button>
          ))}
        </div>
      </div>

      {!chartStats || visiblePoints.length === 0 ? (
        <div
          style={{
            padding: "32px 16px",
            textAlign: "center",
            color: "var(--text-muted)",
            background: "var(--surface-muted)",
            borderRadius: "var(--radius-md)",
          }}
        >
          Log your first scale weigh-in above to plot your EMA trend line.
        </div>
      ) : (
        <>
          {activePoint && (
            <div
              className="row-between"
              style={{
                marginBottom: 10,
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                background: "var(--surface-muted)",
                fontSize: "0.82rem",
              }}
            >
              <span
                style={{
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                {formatShortDate(activePoint.date)}
              </span>
              <div className="row-wrap tabular" style={{ gap: 14 }}>
                <span>
                  <span
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      border: "2px solid var(--protein)",
                      marginRight: 5,
                    }}
                  />
                  Scale:{" "}
                  <strong>
                    {displayActiveWeight(activePoint.scale_weight_lbs)}
                  </strong>
                </span>
                <span>
                  <span
                    style={{
                      display: "inline-block",
                      width: 10,
                      height: 3,
                      borderRadius: 2,
                      background: "var(--primary)",
                      verticalAlign: "middle",
                      marginRight: 5,
                    }}
                  />
                  Trend:{" "}
                  <strong>
                    {displayActiveWeight(activePoint.trend_weight_lbs)}
                  </strong>
                </span>
              </div>
            </div>
          )}

          <div className="chart-wrap">
            <svg
              viewBox={`0 0 ${chartStats.W} ${chartStats.H}`}
              className="chart-svg"
              role="img"
              aria-label="Scale weight and EMA trend weight line chart"
              onMouseLeave={() => setHoverIdx(null)}
              onPointerMove={(e) =>
                handlePointerScrub(e.clientX, e.currentTarget)
              }
              onPointerDown={(e) =>
                handlePointerScrub(e.clientX, e.currentTarget)
              }
            >
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor="var(--primary)"
                    stopOpacity="0.16"
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--primary)"
                    stopOpacity="0.0"
                  />
                </linearGradient>
              </defs>

              {chartStats.yTicks.map((tick, i) => (
                <g key={i}>
                  <line
                    x1={chartStats.PAD_L}
                    x2={chartStats.W - chartStats.PAD_R}
                    y1={tick.y}
                    y2={tick.y}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={chartStats.PAD_L - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    fontSize="10.5"
                    fill="var(--text-subtle)"
                    className="mono"
                  >
                    {tick.val}
                  </text>
                </g>
              ))}

              {chartStats.goalY !== null && chartStats.goalConv !== null && (
                <g>
                  <line
                    x1={chartStats.PAD_L}
                    x2={chartStats.W - chartStats.PAD_R}
                    y1={chartStats.goalY}
                    y2={chartStats.goalY}
                    stroke="var(--carbs)"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={chartStats.W - chartStats.PAD_R - 2}
                    y={
                      chartStats.goalY < chartStats.PAD_T + 14
                        ? chartStats.goalY + 12
                        : chartStats.goalY - 5
                    }
                    textAnchor="end"
                    fontSize="10"
                    fontWeight="600"
                    fill="var(--carbs)"
                  >
                    Goal {chartStats.goalConv} {unit}
                  </text>
                </g>
              )}

              {chartStats.areaPath && (
                <path d={chartStats.areaPath} fill={`url(#${gradId})`} />
              )}

              {chartStats.scaleDots.length > 1 && (
                <path
                  d={chartStats.scaleConnectPath}
                  fill="none"
                  stroke="var(--protein)"
                  strokeOpacity="0.28"
                  strokeWidth="1.4"
                />
              )}

              <path
                d={chartStats.trendPath}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {chartStats.scaleDots.map((dot) => (
                <circle
                  key={dot.idx}
                  cx={dot.x}
                  cy={dot.y}
                  r={safeHoverIdx === dot.idx ? 5.5 : 3.8}
                  fill="var(--surface)"
                  stroke="var(--protein)"
                  strokeWidth="2"
                />
              ))}

              {safeHoverIdx !== null && visiblePoints[safeHoverIdx] && (
                <g>
                  <line
                    x1={chartStats.getX(safeHoverIdx)}
                    x2={chartStats.getX(safeHoverIdx)}
                    y1={chartStats.PAD_T}
                    y2={chartStats.PAD_T + chartStats.plotH}
                    stroke="var(--border-strong)"
                    strokeWidth="1"
                  />
                  <circle
                    cx={chartStats.getX(safeHoverIdx)}
                    cy={chartStats.getY(
                      chartStats.toDisplay(
                        visiblePoints[safeHoverIdx].trend_weight_lbs
                      )
                    )}
                    r={4.5}
                    fill="var(--primary)"
                  />
                </g>
              )}

              {chartStats.xTickIndices.map((idx) => (
                <text
                  key={idx}
                  x={chartStats.getX(idx)}
                  y={chartStats.H - 6}
                  textAnchor={
                    visiblePoints.length === 1
                      ? "middle"
                      : idx === 0
                        ? "start"
                        : idx === visiblePoints.length - 1
                          ? "end"
                          : "middle"
                  }
                  fontSize="10.5"
                  fill="var(--text-subtle)"
                >
                  {formatShortDate(visiblePoints[idx].date)}
                </text>
              ))}
            </svg>
          </div>
        </>
      )}
    </section>
  );
}
