"use client";

import { useMemo, useState } from "react";
import type { MonthlyAnalyticsPoint } from "@/domain/admin/monthly-analytics";

type MetricKey = "revenue_profit" | "orders" | "supplies" | "pro_pay" | "onboarding";
type RangeKey = "6m" | "12m";
type ChartMode = "swoosh" | "bars";

const METRIC_TABS: Array<{ key: MetricKey; label: string }> = [
  { key: "revenue_profit", label: "Revenue & Profit" },
  { key: "orders", label: "Orders" },
  { key: "supplies", label: "Supplies" },
  { key: "pro_pay", label: "Cleanse Pro Pay" },
  { key: "onboarding", label: "Onboarding" },
];

function formatNaira(n: number): string {
  return `₦${Math.round(n || 0).toLocaleString("en-NG")}`;
}

function formatCompact(n: number, isCurrency: boolean): string {
  const abs = Math.abs(n);
  const prefix = isCurrency ? "₦" : "";
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}${prefix}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${prefix}${Math.round(abs / 1_000)}k`;
  return `${sign}${prefix}${abs}`;
}

/** Builds a smooth cubic-bezier SVG path through points (inspired by Cleanse's hand-drawn swoosh). */
function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  let d = `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const dx = (p1.x - p0.x) * 0.42;
    const c1x = p0.x + dx;
    const c2x = p1.x - dx;
    d += ` C${c1x.toFixed(1)},${p0.y.toFixed(1)} ${c2x.toFixed(1)},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
  }
  return d;
}

export default function AnalyticsChartCard({
  monthlyAnalytics,
}: {
  monthlyAnalytics: MonthlyAnalyticsPoint[];
}) {
  const [metric, setMetric] = useState<MetricKey>("revenue_profit");
  const [range, setRange] = useState<RangeKey>("6m");
  const [mode, setMode] = useState<ChartMode>("swoosh");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const visible = useMemo(() => {
    const count = range === "6m" ? 6 : 12;
    return monthlyAnalytics.slice(-count);
  }, [monthlyAnalytics, range]);

  const seriesConfig = useMemo(() => {
    switch (metric) {
      case "revenue_profit":
        return {
          title: "Net Profit & Revenue",
          swooshWord: "Net Profit",
          isCurrency: true,
          primaryLabel: "Net Profit",
          primaryColor: "#7CFC00",
          secondaryLabel: "Revenue",
          secondaryColor: "#B5BCFF",
          values: visible.map((m) => ({
            primary: m.netProfitNaira,
            secondary: m.revenueNaira,
          })),
        };
      case "orders":
        return {
          title: "Orders per Month",
          swooshWord: "Orders",
          isCurrency: false,
          primaryLabel: "Orders",
          primaryColor: "#7CFC00",
          secondaryLabel: null,
          secondaryColor: null,
          values: visible.map((m) => ({ primary: m.ordersCount, secondary: null })),
        };
      case "supplies":
        return {
          title: "Supplies Spend",
          swooshWord: "Supplies",
          isCurrency: true,
          primaryLabel: "Supplies",
          primaryColor: "#7CFC00",
          secondaryLabel: null,
          secondaryColor: null,
          values: visible.map((m) => ({ primary: m.suppliesNaira, secondary: null })),
        };
      case "pro_pay":
        return {
          title: "Cleanse Pro Payments",
          swooshWord: "Pro Pay",
          isCurrency: true,
          primaryLabel: "Paid (Settled)",
          primaryColor: "#7CFC00",
          secondaryLabel: "Unpaid Owed",
          secondaryColor: "#F59E0B",
          values: visible.map((m) => ({
            primary: m.cleanerPaidNaira,
            secondary: m.cleanerOwedNaira,
          })),
        };
      case "onboarding":
        return {
          title: "Onboarding & Active Pros",
          swooshWord: "Onboarding",
          isCurrency: false,
          primaryLabel: "Onboardings",
          primaryColor: "#7CFC00",
          secondaryLabel: "New Pros",
          secondaryColor: "#B5BCFF",
          values: visible.map((m) => ({
            primary: m.onboardingsCount,
            secondary: m.newProsCount,
          })),
        };
    }
  }, [metric, visible]);

  const activeIdx =
    hoveredIdx != null && hoveredIdx >= 0 && hoveredIdx < visible.length
      ? hoveredIdx
      : Math.max(0, visible.length - 1);
  const activePoint = visible[activeIdx];
  const activeVals = seriesConfig.values[activeIdx];

  const totalPrimary = seriesConfig.values.reduce((s, v) => s + v.primary, 0);
  const totalSecondary =
    seriesConfig.secondaryLabel != null
      ? seriesConfig.values.reduce((s, v) => s + (v.secondary ?? 0), 0)
      : null;

  // SVG coordinate system
  const W = 760;
  const H = 236;
  const padL = 56;
  const padR = 24;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = seriesConfig.values.flatMap((v) =>
    v.secondary != null ? [v.primary, v.secondary] : [v.primary]
  );
  const rawMax = Math.max(1, ...allVals);
  const maxVal = rawMax <= 5 ? Math.max(4, rawMax) : Math.ceil(rawMax * 1.15);

  const yFor = (val: number) => {
    const clamped = Math.max(0, val);
    return padT + plotH - (clamped / maxVal) * plotH;
  };
  const xFor = (idx: number) => {
    if (visible.length <= 1) return padL + plotW / 2;
    return padL + (idx / (visible.length - 1)) * plotW;
  };

  const primaryPts = seriesConfig.values.map((v, i) => ({ x: xFor(i), y: yFor(v.primary) }));
  const secondaryPts =
    seriesConfig.secondaryLabel != null
      ? seriesConfig.values.map((v, i) => ({ x: xFor(i), y: yFor(v.secondary ?? 0) }))
      : [];

  const primaryPath = buildSmoothPath(primaryPts);
  const secondaryPath = buildSmoothPath(secondaryPts);
  const areaPath =
    primaryPts.length > 0
      ? `${primaryPath} L${primaryPts[primaryPts.length - 1]!.x.toFixed(1)},${(padT + plotH).toFixed(1)} L${primaryPts[0]!.x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : "";

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    val: Math.round(maxVal * t),
    y: padT + plotH - t * plotH,
  }));

  const formatMetricVal = (v: number) =>
    seriesConfig.isCurrency ? formatNaira(v) : v.toLocaleString("en-NG");

  return (
    <section className="ops-analytics-card" aria-label="Monthly Business Analytics">
      <div className="ops-analytics-head">
        <div>
          <div className="ops-analytics-eyebrow">Data Analysis · Monthly Pulse</div>
          <h2 className="ops-analytics-title">
            Tracking{" "}
            <span className="ops-swoosh-word">
              {seriesConfig.swooshWord}
              <svg
                className="ops-swoosh-svg"
                viewBox="90 102 352 30"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M96,123.5 C140,115 210,108 255,108.5 C267,108.7 277,109.5 278.5,111.5 C280,114 263,117.5 258,121.5 C250,125 254,127.8 266,125.2 C288,122 318,116.5 360,115.5 C395,114.5 420,119 436,123.5" />
              </svg>
            </span>
          </h2>
        </div>

        <div className="ops-analytics-controls">
          <div className="ops-analytics-seg" role="group" aria-label="Chart style">
            <button
              type="button"
              className={`ops-analytics-seg-btn ${mode === "swoosh" ? "is-active" : ""}`}
              onClick={() => setMode("swoosh")}
            >
              Swoosh
            </button>
            <button
              type="button"
              className={`ops-analytics-seg-btn ${mode === "bars" ? "is-active" : ""}`}
              onClick={() => setMode("bars")}
            >
              Bars
            </button>
          </div>

          <div className="ops-analytics-seg" role="group" aria-label="Month range">
            <button
              type="button"
              className={`ops-analytics-seg-btn ${range === "6m" ? "is-active" : ""}`}
              onClick={() => setRange("6m")}
            >
              6M
            </button>
            <button
              type="button"
              className={`ops-analytics-seg-btn ${range === "12m" ? "is-active" : ""}`}
              onClick={() => setRange("12m")}
            >
              12M
            </button>
          </div>
        </div>
      </div>

      {/* Metric switcher pills */}
      <div className="ops-analytics-tabs" role="tablist" aria-label="Analytics metric">
        {METRIC_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={metric === tab.key}
            className={`ops-analytics-tab ${metric === tab.key ? "is-active" : ""}`}
            onClick={() => setMetric(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Summary & Active Month Readout */}
      <div className="ops-analytics-readout">
        <div className="ops-analytics-readout-main">
          <div className="ops-analytics-readout-label">
            {range === "6m" ? "6-Month" : "12-Month"} Total · {seriesConfig.primaryLabel}
          </div>
          <div className="ops-analytics-readout-val">{formatMetricVal(totalPrimary)}</div>
          {totalSecondary != null && (
            <div className="ops-analytics-readout-sub">
              {seriesConfig.secondaryLabel}: <strong>{formatMetricVal(totalSecondary)}</strong>
            </div>
          )}
        </div>

        {activePoint && activeVals && (
          <div className="ops-analytics-focus-pill">
            <div className="ops-analytics-focus-month">{activePoint.label}</div>
            <div className="ops-analytics-focus-metrics">
              <span>
                <i className="ops-dot" style={{ background: seriesConfig.primaryColor }} />
                {seriesConfig.primaryLabel}: <strong>{formatMetricVal(activeVals.primary)}</strong>
              </span>
              {seriesConfig.secondaryLabel && activeVals.secondary != null && (
                <span>
                  <i className="ops-dot" style={{ background: seriesConfig.secondaryColor ?? "#B5BCFF" }} />
                  {seriesConfig.secondaryLabel}: <strong>{formatMetricVal(activeVals.secondary)}</strong>
                </span>
              )}
              <span className="ops-focus-meta">
                {activePoint.ordersCount} order{activePoint.ordersCount === 1 ? "" : "s"} ·{" "}
                {activePoint.onboardingsCount} onboarded
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Custom SVG Chart */}
      <div className="ops-analytics-canvas">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="ops-analytics-svg"
          role="img"
          aria-label={`${seriesConfig.title} monthly chart`}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="cleanseGreenArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7CFC00" stopOpacity="0.34" />
              <stop offset="85%" stopColor="#7CFC00" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#7CFC00" stopOpacity="0" />
            </linearGradient>
            <filter id="cleanseGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Horizontal grid lines */}
          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                y1={t.y}
                x2={W - padR}
                y2={t.y}
                stroke="rgba(181, 188, 255, 0.14)"
                strokeDasharray={idx === 0 ? undefined : "4 4"}
              />
              <text
                x={padL - 10}
                y={t.y + 4}
                textAnchor="end"
                fill="rgba(181, 188, 255, 0.72)"
                fontSize="11"
                fontFamily="var(--font-body)"
              >
                {formatCompact(t.val, seriesConfig.isCurrency)}
              </text>
            </g>
          ))}

          {/* Active month vertical guide */}
          {activePtsGuide(visible, activeIdx, xFor, padT, plotH)}

          {mode === "swoosh" ? (
            <>
              {/* Secondary comparison curve */}
              {secondaryPath && (
                <path
                  d={secondaryPath}
                  fill="none"
                  stroke={seriesConfig.secondaryColor ?? "#B5BCFF"}
                  strokeWidth="2.2"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                  opacity="0.85"
                />
              )}

              {/* Primary Green Swoosh area + stroke */}
              {areaPath && <path d={areaPath} fill="url(#cleanseGreenArea)" />}
              {primaryPath && (
                <path
                  d={primaryPath}
                  fill="none"
                  stroke="#7CFC00"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter="url(#cleanseGlow)"
                />
              )}

              {/* Data nodes */}
              {secondaryPts.map((pt, i) => (
                <circle
                  key={`sec-${i}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={i === activeIdx ? 4.5 : 3}
                  fill={seriesConfig.secondaryColor ?? "#B5BCFF"}
                  opacity={i === activeIdx ? 1 : 0.75}
                />
              ))}
              {primaryPts.map((pt, i) => (
                <g key={`pri-${i}`}>
                  {i === activeIdx && (
                    <circle cx={pt.x} cy={pt.y} r="9" fill="#7CFC00" opacity="0.22" />
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={i === activeIdx ? 5.5 : 4}
                    fill="#7CFC00"
                    stroke="#1A0D33"
                    strokeWidth="2"
                  />
                </g>
              ))}
            </>
          ) : (
            /* Monthly Bars Mode */
            visible.map((m, i) => {
              const v = seriesConfig.values[i]!;
              const colW = Math.min(44, plotW / Math.max(1, visible.length) - 12);
              const cx = xFor(i);
              const hasSec = seriesConfig.secondaryLabel != null && v.secondary != null;
              const barW = hasSec ? Math.max(8, colW * 0.44) : Math.max(12, colW * 0.68);
              const baseY = padT + plotH;
              const y1 = yFor(v.primary);
              const h1 = Math.max(2, baseY - y1);
              const y2 = hasSec ? yFor(v.secondary ?? 0) : baseY;
              const h2 = hasSec ? Math.max(2, baseY - y2) : 0;

              return (
                <g key={m.monthKey}>
                  {hasSec && (
                    <rect
                      x={cx - barW - 2}
                      y={y2}
                      width={barW}
                      height={h2}
                      rx="5"
                      fill={seriesConfig.secondaryColor ?? "#B5BCFF"}
                      opacity={i === activeIdx ? 0.95 : 0.65}
                    />
                  )}
                  <rect
                    x={hasSec ? cx + 2 : cx - barW / 2}
                    y={y1}
                    width={barW}
                    height={h1}
                    rx="5"
                    fill="#7CFC00"
                    opacity={i === activeIdx ? 1 : 0.85}
                  />
                </g>
              );
            })
          )}

          {/* X-axis month labels + invisible hover/tap columns */}
          {visible.map((m, i) => {
            const x = xFor(i);
            const sliceW = visible.length > 1 ? plotW / (visible.length - 1) : plotW;
            return (
              <g key={m.monthKey}>
                <text
                  x={x}
                  y={H - 10}
                  textAnchor="middle"
                  fill={i === activeIdx ? "#7CFC00" : "rgba(255, 255, 255, 0.72)"}
                  fontSize="11.5"
                  fontWeight={i === activeIdx ? "700" : "600"}
                  fontFamily="var(--font-header)"
                >
                  {m.shortLabel}
                </text>
                <rect
                  x={x - sliceW / 2}
                  y={padT - 8}
                  width={sliceW}
                  height={plotH + 34}
                  fill="transparent"
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onClick={() => setHoveredIdx(i)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

function activePtsGuide(
  visible: MonthlyAnalyticsPoint[],
  activeIdx: number,
  xFor: (idx: number) => number,
  padT: number,
  plotH: number
) {
  if (visible.length === 0) return null;
  const x = xFor(activeIdx);
  return (
    <line
      x1={x}
      y1={padT}
      x2={x}
      y2={padT + plotH}
      stroke="rgba(124, 252, 0, 0.35)"
      strokeWidth="1.2"
      strokeDasharray="3 3"
    />
  );
}
