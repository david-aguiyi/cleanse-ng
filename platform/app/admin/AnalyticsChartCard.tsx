"use client";

import { useMemo, useState } from "react";
import type { MonthlyAnalyticsPoint } from "@/domain/admin/monthly-analytics";

type MetricKey = "revenue_profit" | "service_split" | "orders" | "supplies" | "pro_pay" | "onboarding";
type RangeKey = "6m" | "12m";
type ChartMode = "swoosh" | "bars";

const METRIC_TABS: Array<{ key: MetricKey; label: string }> = [
  { key: "revenue_profit", label: "Revenue & Profit" },
  { key: "service_split", label: "Routine vs Deep/Post-Con" },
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

/** Smooth cubic-bezier curve through points (no gradients, crisp solid stroke). */
function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  let d = `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const dx = (p1.x - p0.x) * 0.42;
    d += ` C${(p0.x + dx).toFixed(1)},${p0.y.toFixed(1)} ${(p1.x - dx).toFixed(1)},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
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
          title: "Net Profit & Paid Revenue",
          swooshWord: "Net Profit",
          isCurrency: true,
          primaryLabel: "Net Profit",
          primaryColor: "#7CFC00",
          secondaryLabel: "Paid Revenue",
          secondaryColor: "#B5BCFF",
          values: visible.map((m) => ({
            primary: m.netProfitNaira,
            secondary: m.revenueNaira,
          })),
        };
      case "service_split":
        return {
          title: "Routine vs Deep & Post-Construction (Paid)",
          swooshWord: "Service Split",
          isCurrency: true,
          primaryLabel: "Routine (Paid)",
          primaryColor: "#7CFC00",
          secondaryLabel: "Deep & Post-Con (Paid)",
          secondaryColor: "#B5BCFF",
          values: visible.map((m) => ({
            primary: m.routineRevenueNaira,
            secondary: m.deepRevenueNaira,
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
          secondaryColor: "#B5BCFF",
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

  // SVG coordinate system with generous padding so axis labels never collide
  const W = 780;
  const H = 248;
  const padL = 62;
  const padR = 26;
  const padT = 20;
  const padB = 38;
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
    <section className="ops-fin-card ops-analytics-shell" aria-label="Monthly Business Analytics">
      {/* Crisp White Header matching Cleanse.ng Admin cards */}
      <div className="ops-analytics-head">
        <div>
          <div className="ops-section-eyebrow">Data Analysis · Monthly Pulse</div>
          <h2 className="ops-analytics-title-light">
            Tracking{" "}
            <span className="ops-swoosh-word-light">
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
          <div className="ops-analytics-seg-light" role="group" aria-label="Chart style">
            <button
              type="button"
              className={`ops-analytics-seg-btn-light ${mode === "swoosh" ? "is-active" : ""}`}
              onClick={() => setMode("swoosh")}
            >
              Swoosh
            </button>
            <button
              type="button"
              className={`ops-analytics-seg-btn-light ${mode === "bars" ? "is-active" : ""}`}
              onClick={() => setMode("bars")}
            >
              Bars
            </button>
          </div>

          <div className="ops-analytics-seg-light" role="group" aria-label="Month range">
            <button
              type="button"
              className={`ops-analytics-seg-btn-light ${range === "6m" ? "is-active" : ""}`}
              onClick={() => setRange("6m")}
            >
              6M
            </button>
            <button
              type="button"
              className={`ops-analytics-seg-btn-light ${range === "12m" ? "is-active" : ""}`}
              onClick={() => setRange("12m")}
            >
              12M
            </button>
          </div>
        </div>
      </div>

      {/* Metric switcher pills */}
      <div className="ops-chips" role="tablist" aria-label="Analytics metric" style={{ marginTop: 14, marginBottom: 14 }}>
        {METRIC_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={metric === tab.key}
            className={`ops-chip ${metric === tab.key ? "is-active" : ""}`}
            onClick={() => setMetric(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Solid Deep Purple Chart Stage (Zero Gradients) */}
      <div className="ops-analytics-stage">
        <div className="ops-analytics-readout">
          <div className="ops-analytics-readout-main">
            <div className="ops-analytics-readout-label">
              {range === "6m" ? "6-Month" : "12-Month"} Total · {seriesConfig.primaryLabel}
            </div>
            <div className="ops-analytics-readout-val">{formatMetricVal(totalPrimary)}</div>
            {totalSecondary != null && (
              <div className="ops-analytics-readout-sub">
                {seriesConfig.secondaryLabel}: <strong>{formatMetricVal(totalSecondary)}</strong>
                {metric === "revenue_profit" && (
                  <>
                    {" "}· To Be Balanced:{" "}
                    <strong>{formatNaira(visible.reduce((s, m) => s + m.toBeBalancedNaira, 0))}</strong>
                  </>
                )}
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
                {metric === "revenue_profit" && activePoint.toBeBalancedNaira > 0 && (
                  <span>
                    <i className="ops-dot" style={{ background: "#F59E0B" }} />
                    To Be Balanced: <strong>{formatNaira(activePoint.toBeBalancedNaira)}</strong>
                  </span>
                )}
                <span className="ops-focus-meta">
                  {metric === "service_split"
                    ? `${activePoint.routineOrdersCount} routine · ${activePoint.deepOrdersCount} deep/post-con`
                    : `${activePoint.ordersCount} order${activePoint.ordersCount === 1 ? "" : "s"} · ${activePoint.onboardingsCount} onboarded`}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Legend */}
        <div className="ops-analytics-legend">
          <span>
            <i className="ops-dot" style={{ background: "#7CFC00" }} />
            {seriesConfig.primaryLabel}
          </span>
          {seriesConfig.secondaryLabel && (
            <span>
              <i className="ops-dot" style={{ background: "#B5BCFF" }} />
              {seriesConfig.secondaryLabel}
            </span>
          )}
        </div>

        {/* Custom Solid Vector SVG Chart */}
        <div className="ops-analytics-canvas">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="ops-analytics-svg"
            role="img"
            aria-label={`${seriesConfig.title} monthly chart`}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {/* Horizontal grid lines */}
            {yTicks.map((t, idx) => (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={t.y}
                  x2={W - padR}
                  y2={t.y}
                  stroke={idx === 0 ? "rgba(181, 188, 255, 0.28)" : "rgba(181, 188, 255, 0.14)"}
                  strokeDasharray={idx === 0 ? undefined : "4 4"}
                />
                <text
                  x={padL - 12}
                  y={t.y + 4}
                  textAnchor="end"
                  fill="#B5BCFF"
                  fontSize="11"
                  fontFamily="var(--font-body)"
                >
                  {formatCompact(t.val, seriesConfig.isCurrency)}
                </text>
              </g>
            ))}

            {/* Active month vertical guide */}
            {visible.length > 0 && (
              <line
                x1={xFor(activeIdx)}
                y1={padT}
                x2={xFor(activeIdx)}
                y2={padT + plotH}
                stroke="rgba(124, 252, 0, 0.45)"
                strokeWidth="1.2"
                strokeDasharray="3 3"
              />
            )}

            {mode === "swoosh" ? (
              <>
                {secondaryPath && (
                  <path
                    d={secondaryPath}
                    fill="none"
                    stroke="#B5BCFF"
                    strokeWidth="2.2"
                    strokeDasharray="5 4"
                    strokeLinecap="round"
                  />
                )}

                {areaPath && (
                  <path d={areaPath} fill="#7CFC00" fillOpacity="0.10" />
                )}

                {primaryPath && (
                  <path
                    d={primaryPath}
                    fill="none"
                    stroke="#7CFC00"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {secondaryPts.map((pt, i) => (
                  <circle
                    key={`sec-${i}`}
                    cx={pt.x}
                    cy={pt.y}
                    r={i === activeIdx ? 4.5 : 3}
                    fill="#B5BCFF"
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
              visible.map((m, i) => {
                const v = seriesConfig.values[i]!;
                const colW = Math.min(44, plotW / Math.max(1, visible.length) - 10);
                const cx = xFor(i);
                const hasSec = seriesConfig.secondaryLabel != null && v.secondary != null;
                const barW = hasSec ? Math.max(8, colW * 0.44) : Math.max(12, colW * 0.68);
                const baseY = padT + plotH;
                const y1 = yFor(v.primary);
                const h1 = v.primary > 0 ? Math.max(4, baseY - y1) : 0;
                const y2 = hasSec ? yFor(v.secondary ?? 0) : baseY;
                const h2 = hasSec && (v.secondary ?? 0) > 0 ? Math.max(4, baseY - y2) : 0;

                return (
                  <g key={m.monthKey}>
                    {hasSec && h2 > 0 && (
                      <rect
                        x={cx - barW - 2}
                        y={y2}
                        width={barW}
                        height={h2}
                        rx="4"
                        fill="#B5BCFF"
                        opacity={i === activeIdx ? 1 : 0.78}
                      />
                    )}
                    {h1 > 0 && (
                      <rect
                        x={hasSec ? cx + 2 : cx - barW / 2}
                        y={y1}
                        width={barW}
                        height={h1}
                        rx="4"
                        fill="#7CFC00"
                        opacity={i === activeIdx ? 1 : 0.88}
                      />
                    )}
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
                    y={H - 12}
                    textAnchor="middle"
                    fill={i === activeIdx ? "#7CFC00" : "#EDEDF2"}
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
                    height={plotH + 38}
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
      </div>
    </section>
  );
}
