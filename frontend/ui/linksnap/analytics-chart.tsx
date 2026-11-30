'use client';

import { useEffect, useState } from 'react';
import { DailyClickStat } from '@/shared/contracts/linksnap';
import { m, useReducedMotion } from 'motion/react';
import { formatDisplayDate } from '@/frontend/shared/format';
import { LINK_ANALYTICS_CHART_COPY } from './analytics-chart-copy';

interface AnalyticsChartProps {
  stats: DailyClickStat[];
  /** The selected preset's own label, such as `30 يوم`, so the card names its period (#1085). */
  rangeLabel: string;
}

export function AnalyticsChart({ stats, rangeLabel }: AnalyticsChartProps) {
  const reducedMotion = useReducedMotion();
  const [animate, setAnimate] = useState(false);
  const [tooltipBg, setTooltipBg] = useState('240 8% 11%');

  useEffect(() => {
    if (reducedMotion) {
      setAnimate(true);
      return;
    }
    const timer = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(timer);
  }, [reducedMotion]);

  useEffect(() => {
    const update = () => {
      setTooltipBg(
        getComputedStyle(document.documentElement).getPropertyValue('--card').trim() || '240 8% 11%'
      );
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // If no stats, render empty state
  if (!stats || stats.length === 0) {
    return (
      <m.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.33, 1, 0.68, 1] }}
        data-visual="link-analytics-chart-empty"
        className="h-64 flex items-center justify-center bg-muted/30 rounded-xl border border-dashed border-border"
      >
        <p className="text-sm text-muted-foreground">{LINK_ANALYTICS_CHART_COPY.empty}</p>
      </m.div>
    );
  }

  const maxClicks = Math.max(...stats.map((s) => s.clicks), 5);
  // The card names the period it is painting, not a fixed week (#1085).
  const title = LINK_ANALYTICS_CHART_COPY.title.replace('{range}', rangeLabel);
  const ariaLabel = LINK_ANALYTICS_CHART_COPY.ariaLabel.replace('{range}', rangeLabel);
  const height = 180;
  const width = 500;
  const paddingLeft = 40;
  const paddingRight = 20;
  const paddingTop = 20;
  const paddingBottom = 30;

  const chartWidth = width - paddingLeft - paddingRight;
  const chartHeight = height - paddingTop - paddingBottom;

  const points = stats.map((stat, index) => {
    const t = stats.length === 1 ? 0.5 : index / (stats.length - 1);
    const x = paddingLeft + t * chartWidth;
    const y = paddingTop + chartHeight - (stat.clicks / maxClicks) * chartHeight;
    return { x, y, stat };
  });

  const linePath = points.reduce((path, p, i) => {
    return i === 0 ? `M ${p.x} ${p.y}` : `${path} L ${p.x} ${p.y}`;
  }, '');

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1]!.x} ${paddingTop + chartHeight} L ${points[0]!.x} ${paddingTop + chartHeight} Z`
      : '';

  return (
    <m.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.25, ease: [0.33, 1, 0.68, 1] }}
      data-visual="link-analytics-chart"
      className="w-full bg-card p-6 rounded-xl border border-border shadow-sm card-lift"
    >
      <p
        data-visual="link-analytics-chart-title"
        className="text-sm font-medium text-muted-foreground mb-4 uppercase tracking-wider"
      >
        {title}
      </p>
      <div className="relative w-full overflow-x-auto">
        <svg
          data-visual="link-analytics-chart-plot"
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible"
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            <linearGradient id="chart-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.2" />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
            const y = paddingTop + chartHeight * ratio;
            const label = Math.round(maxClicks * (1 - ratio));
            return (
              <g key={i} className="opacity-40">
                <line
                  x1={paddingLeft}
                  y1={y}
                  x2={width - paddingRight}
                  y2={y}
                  stroke="currentColor"
                  className="text-border/50"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
                <text
                  x={paddingLeft - 10}
                  y={y + 4}
                  textAnchor="end"
                  data-visual={i === 0 ? 'link-analytics-chart-axis' : undefined}
                  className="text-[10px] font-mono fill-muted-foreground"
                >
                  {label}
                </text>
              </g>
            );
          })}

          {/* Area Fill */}
          {areaPath && (
            <path
              d={
                animate
                  ? areaPath
                  : `M ${points[0]?.x ?? 0} ${paddingTop + chartHeight} L ${points[points.length - 1]?.x ?? 0} ${paddingTop + chartHeight} Z`
              }
              fill="url(#chart-grad)"
              className="transition-safe duration-700 ease-out-cubic"
              style={{ transitionTimingFunction: 'var(--ease-out-cubic)' }}
            />
          )}

          {/* Line Path */}
          {linePath && (
            <path
              d={animate ? linePath : `M ${points[0]?.x ?? 0} ${paddingTop + chartHeight}`}
              fill="none"
              stroke="hsl(var(--primary))"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="transition-safe duration-700 ease-out-cubic"
              style={{ transitionTimingFunction: 'var(--ease-out-cubic)' }}
            />
          )}

          {/* Circle markers and tooltips */}
          {points.map((p, i) => (
            <g key={i} className="group cursor-pointer">
              <circle
                cx={p.x}
                cy={p.y}
                r="4"
                fill="hsl(var(--primary))"
                stroke="hsl(var(--background))"
                strokeWidth="2"
                data-visual={
                  i === 0
                    ? 'link-analytics-chart-first'
                    : i === points.length - 1
                      ? 'link-analytics-chart-last'
                      : undefined
                }
                className="transition-safe duration-200"
              />
              {/* Invisible touch target */}
              <circle cx={p.x} cy={p.y} r="12" fill="transparent" />
              {/* Tooltip on Hover */}
              <g className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
                <rect
                  x={Math.max(p.x - 35, paddingLeft)}
                  y={p.y - 32}
                  width="70"
                  height="22"
                  rx="4"
                  fill={`hsl(${tooltipBg})`}
                />
                <text
                  x={Math.max(p.x, paddingLeft + 35)}
                  y={p.y - 17}
                  textAnchor="middle"
                  fill="white"
                  className="text-[10px] font-mono font-medium"
                >
                  {LINK_ANALYTICS_CHART_COPY.clicks.replace('{count}', String(p.stat.clicks))}
                </text>
              </g>
            </g>
          ))}

          {/* Date Labels */}
          {stats.map((stat, index) => {
            const t = stats.length === 1 ? 0.5 : index / (stats.length - 1);
            const x = paddingLeft + t * chartWidth;
            // A short month/day label, in the calendar the member reads.
            const dateParts = stat.date.split('-');
            const labelStr =
              dateParts.length === 3
                ? formatDisplayDate(
                    new Date(Number(dateParts[0]), Number(dateParts[1]) - 1, Number(dateParts[2])),
                    { month: 'short', day: 'numeric', year: undefined }
                  )
                : stat.date;

            return (
              <text
                key={index}
                x={x}
                y={height - 10}
                textAnchor="middle"
                className="text-[9px] font-medium fill-muted-foreground font-mono"
              >
                {labelStr}
              </text>
            );
          })}
        </svg>
      </div>
    </m.div>
  );
}
