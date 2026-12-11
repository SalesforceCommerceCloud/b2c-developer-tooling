/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Metrics API charts on the Explorer's time axis: one small line chart per
// metric (each with its own scale), a shared hover line that reads every lane
// at the same time, and a "Show logs" action per series. Click a chart to
// search a shorter interval around that time.
import * as React from 'react';
import {useEffect, useRef, useState} from 'react';
import {Spinner} from '../shared/components/Spinner.js';
import {laneMax, linePath, nearestPoint, typicalStep, xPct} from './chart-geometry.js';
import {formatMetricValue, formatStep} from './metric-format.js';
import {formatUtc} from './time.js';
import {
  EXPLORER_METRIC_CATEGORIES,
  METRIC_CATEGORY_LABELS,
  type ExplorerMetricCategory,
  type ExplorerMetrics,
  type LogSearchQuery,
  type MetricLane,
  type MetricsAvailability,
} from './protocol.js';

const LANE_HEIGHT = 34;
/** Metrics ticked until the person picks others. */
const DEFAULT_LANES = 3;

interface Props {
  category: ExplorerMetricCategory;
  from: number;
  loading: boolean;
  metrics?: ExplorerMetrics;
  onCategoryChange: (category: ExplorerMetricCategory) => void;
  onRetry: () => void;
  /** A period dragged out on a chart. */
  onSelectRange: (from: number, to: number) => void;
  onSelectTime: (time: number) => void;
  onSelectedChange: (metricIds: string[]) => void;
  onShowLogs: (query: LogSearchQuery) => void;
  /** Vertical lines drawn on every lane, such as job runs. */
  overlay?: React.ReactNode;
  /** Metrics ticked for this category, or undefined for the defaults. */
  selected?: string[];
  status: MetricsAvailability;
  to: number;
}

export function MetricsStrip({
  category,
  from,
  loading,
  metrics,
  onCategoryChange,
  onRetry,
  onSelectRange,
  onSelectTime,
  onSelectedChange,
  onShowLogs,
  overlay,
  selected,
  status,
  to,
}: Props) {
  const [hover, setHover] = useState<number>();
  /** The period being dragged out, shared by every lane so they stay in step. */
  const [brush, setBrush] = useState<{anchor: number; current: number}>();
  const cancelDrag = useRef<() => void>();
  useEffect(() => () => cancelDrag.current?.(), []);

  /** Starts a drag on a plot; a release without movement is a click. */
  const startDrag = (clientX: number, rect: DOMRect) => {
    cancelDrag.current?.();
    const timeOf = (x: number) =>
      Math.min(to, Math.max(from, from + ((x - rect.left) / Math.max(1, rect.width)) * (to - from)));
    const anchor = timeOf(clientX);
    let moved = false;
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', end);
      cancelDrag.current = undefined;
      setBrush(undefined);
    };
    const move = (e: MouseEvent) => {
      // Released outside the panel, where the webview doesn't hear the mouseup: drop the drag.
      if (e.buttons === 0) {
        end();
        return;
      }
      if (Math.abs(e.clientX - clientX) >= 4) moved = true;
      const current = timeOf(e.clientX);
      setBrush({anchor, current});
      setHover(current);
    };
    const up = (e: MouseEvent) => {
      const current = timeOf(e.clientX);
      end();
      if (!moved) onSelectTime(anchor);
      else if (Math.abs(current - anchor) >= 1000) onSelectRange(Math.min(anchor, current), Math.max(anchor, current));
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', end);
    cancelDrag.current = end;
    setBrush({anchor, current: anchor});
  };
  if (status.state === 'disabled') return null;
  // Lanes drawn for another range or category are not shown on this axis.
  const current =
    metrics && metrics.category === category && metrics.from === from && metrics.to === to ? metrics : undefined;

  const header = (
    <div className="lx-metrics__head">
      <label className="lx-option" title="Metrics API category to chart">
        Metrics
        <select
          className="select"
          value={category}
          onChange={(e) => onCategoryChange(e.currentTarget.value as ExplorerMetricCategory)}
        >
          {EXPLORER_METRIC_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {METRIC_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </label>
      {loading ? <Spinner size="sm" /> : null}
      {hover === undefined ? null : <span className="muted">{formatUtc(hover)} UTC</span>}
      <span className="lx-spacer" />
    </div>
  );
  const chosen = current ? (selected ?? current.lanes.slice(0, DEFAULT_LANES).map((l) => l.metricId)) : [];
  const picker =
    current && current.lanes.length > 0 ? (
      <div className="lx-metrics__picker" role="group" aria-label="Metrics to chart">
        {current.lanes.map((lane) => (
          <label key={lane.metricId} className="lx-check" title={lane.description}>
            <input
              type="checkbox"
              checked={chosen.includes(lane.metricId)}
              onChange={(e) =>
                onSelectedChange(
                  e.currentTarget.checked
                    ? current.lanes.map((l) => l.metricId).filter((id) => id === lane.metricId || chosen.includes(id))
                    : chosen.filter((id) => id !== lane.metricId),
                )
              }
            />
            {lane.title}
          </label>
        ))}
      </div>
    ) : null;

  if (status.state === 'unavailable' || status.state === 'error') {
    return (
      <div className="lx-metrics">
        {header}
        <div className="lx-metrics__notice" title={status.state === 'unavailable' ? status.hint : undefined}>
          <span className="ic ic-info" aria-hidden />
          <span>
            {status.state === 'unavailable' ? 'Metrics unavailable: ' : 'Metrics could not be loaded: '}
            {status.message}
          </span>
          <button type="button" className="btn-ghost" onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="lx-metrics" onMouseLeave={() => setHover(undefined)}>
      {header}
      {current && current.lanes.length === 0 ? (
        <div className="lx-metrics__notice muted">No {METRIC_CATEGORY_LABELS[category]} metrics in this range.</div>
      ) : null}
      {picker}
      {current?.lanes
        .filter((lane) => chosen.includes(lane.metricId))
        .map((lane) => (
          <Lane
            key={lane.metricId}
            lane={lane}
            from={from}
            to={to}
            hover={hover}
            brush={brush}
            overlay={overlay}
            onDragStart={startDrag}
            onHover={setHover}
            onShowLogs={onShowLogs}
          />
        ))}
    </div>
  );
}

function Lane({
  brush,
  from,
  hover,
  lane,
  onDragStart,
  onHover,
  onShowLogs,
  overlay,
  to,
}: {
  from: number;
  brush?: {anchor: number; current: number};
  hover?: number;
  lane: MetricLane;
  onDragStart: (clientX: number, rect: DOMRect) => void;
  onHover: (time: number | undefined) => void;
  onShowLogs: (query: LogSearchQuery) => void;
  overlay?: React.ReactNode;
  to: number;
}) {
  const max = laneMax(lane.series);
  const step = Math.max(...lane.series.map((s) => typicalStep(s.points)));
  const timeAt = (event: React.MouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return from + ((event.clientX - rect.left) / Math.max(1, rect.width)) * (to - from);
  };
  const values =
    hover === undefined
      ? []
      : lane.series.map((s) => {
          const index = nearestPoint(s.points, hover, step);
          return {series: s, value: index === undefined ? undefined : s.points[index][1]};
        });
  const single = lane.series.length === 1 ? lane.series[0] : undefined;
  const hoverPct = hover === undefined ? undefined : xPct(hover, from, to);

  return (
    <div className="lx-lane">
      <div className="lx-lane__head">
        <span className="lx-lane__title" title={lane.description}>
          {lane.title}
        </span>
        {lane.peakOfMs ? <span className="muted">peak per {formatStep(lane.peakOfMs)}</span> : null}
        {hover === undefined ? (
          <span className="muted">max {formatMetricValue(max, lane.unit)}</span>
        ) : (
          <span className="lx-lane__values">
            {values.map(({series, value}) => (
              <span key={series.key} className="lx-lane__value">
                {lane.series.length > 1 ? <i className={`lx-series-swatch lx-series--${series.color}`} /> : null}
                {value === undefined ? 'no data' : formatMetricValue(value, lane.unit)}
              </span>
            ))}
          </span>
        )}
        <span className="lx-spacer" />
        {single?.query ? (
          <button
            type="button"
            className="btn-ghost lx-lane__logs"
            onClick={() => onShowLogs(single.query!)}
            title={`Search ${single.queryLabel ?? 'these logs'} in this time range`}
          >
            Show logs
          </button>
        ) : null}
      </div>
      <div
        className="lx-lane__plot"
        onMouseMove={(e) => onHover(timeAt(e))}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          onDragStart(e.clientX, e.currentTarget.getBoundingClientRect());
        }}
        title="Click to search a shorter interval around this time, or drag to search the period you select"
      >
        {overlay}
        {brush && Math.abs(brush.current - brush.anchor) > 0 ? (
          <span
            className="lx-lane__brush"
            style={{
              left: `${xPct(Math.min(brush.anchor, brush.current), from, to)}%`,
              width: `${xPct(Math.max(brush.anchor, brush.current), from, to) - xPct(Math.min(brush.anchor, brush.current), from, to)}%`,
            }}
          />
        ) : null}
        {hoverPct === undefined ? null : <span className="lx-lane__cursor" style={{left: `${hoverPct}%`}} />}
        <svg
          className="lx-lane__chart"
          viewBox={`0 0 100 ${LANE_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${lane.title} over time`}
        >
          {lane.series.map((s) => (
            <path
              key={s.key}
              className={`lx-line lx-series--${s.color}`}
              d={linePath(s.points, {from, to, max, height: LANE_HEIGHT})}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
      {lane.series.length > 1 || lane.more > 0 ? (
        <div className="lx-lane__legend">
          {lane.series.map((s) => (
            <span key={s.key} className="lx-legend-item">
              <i className={`lx-series-swatch lx-series--${s.color}`} />
              {s.query ? (
                <button
                  type="button"
                  className="lx-legend-item__link"
                  onClick={() => onShowLogs(s.query!)}
                  title={`Show logs: ${s.queryLabel ?? s.label}, in this time range`}
                >
                  {s.label}
                </button>
              ) : (
                <span>{s.label}</span>
              )}
            </span>
          ))}
          {lane.more > 0 ? <span className="muted">+{lane.more} more</span> : null}
        </div>
      ) : null}
    </div>
  );
}
