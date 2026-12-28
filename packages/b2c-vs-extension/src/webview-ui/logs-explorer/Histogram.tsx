/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Bar chart of the loaded entries over the searched range, stacked by
// severity. Click a bar to search just that interval. Gridlines and empty-slot
// ticks show the plot area; when only the newest entries were loaded, the
// older part of the range is shaded as not loaded rather than left blank.
import * as React from 'react';
import {useMemo, useState} from 'react';
import {xPct} from './chart-geometry.js';
import {formatUtc} from './time.js';
import type {ExplorerRow} from './protocol.js';

const NICE_STEPS_MS = [
  1000,
  5000,
  15_000,
  30_000,
  60_000,
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  3_600_000,
  3 * 3_600_000,
  6 * 3_600_000,
  12 * 3_600_000,
  86_400_000,
];
const TARGET_BARS = 60;
const HEIGHT = 56;

type Group = 'error' | 'other' | 'warn';
const groupOf = (level: string): Group =>
  level === 'ERROR' || level === 'FATAL' ? 'error' : level === 'WARN' ? 'warn' : 'other';

export interface Bucket {
  counts: Record<Group, number>;
  end: number;
  start: number;
  total: number;
}

/** Splits [from, to] into evenly sized buckets and counts rows in each. */
export function bucketRows(rows: ExplorerRow[], from: number, to: number): {buckets: Bucket[]; stepMs: number} {
  const span = Math.max(1000, to - from);
  const stepMs = NICE_STEPS_MS.find((step) => span / step <= TARGET_BARS) ?? 86_400_000;
  const first = Math.floor(from / stepMs) * stepMs;
  const buckets: Bucket[] = [];
  for (let start = first; start < to; start += stepMs) {
    buckets.push({start, end: start + stepMs, total: 0, counts: {error: 0, warn: 0, other: 0}});
  }
  for (const row of rows) {
    const index = Math.floor((row.timestampMs - first) / stepMs);
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.total++;
    bucket.counts[groupOf(row.level)]++;
  }
  return {buckets, stepMs};
}

function stepLabel(ms: number): string {
  if (ms < 60_000) return `${ms / 1000}s`;
  if (ms < 3_600_000) return `${ms / 60_000}m`;
  if (ms < 86_400_000) return `${ms / 3_600_000}h`;
  return '1d';
}

/** Where the loaded entries stop: older than this, the range was not loaded. */
export function loadedFrom(rows: ExplorerRow[], from: number, truncated: boolean): number | undefined {
  if (!truncated || rows.length === 0) return undefined;
  const oldest = Math.min(...rows.map((r) => r.timestampMs));
  return oldest > from ? oldest : undefined;
}

/** `HH:mm` (or `MM-DD HH:mm` for ranges over a day) in UTC, for axis ticks. */
function tickLabel(ms: number, span: number): string {
  const iso = new Date(ms).toISOString();
  return span > 86_400_000 ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : iso.slice(11, 16);
}

const TICKS = [0.25, 0.5, 0.75];

interface Props {
  from: number;
  onSelectRange: (from: number, to: number) => void;
  /** Time of the entry at the top of the list, marked on the chart while scrolled. */
  position?: number;
  /** Drawn over the plot, such as event markers. */
  overlay?: React.ReactNode;
  rows: ExplorerRow[];
  to: number;
  truncated?: boolean;
}

export function Histogram({from, onSelectRange, overlay, position, rows, to, truncated = false}: Props) {
  const {buckets, stepMs} = useMemo(() => bucketRows(rows, from, to), [rows, from, to]);
  const [hover, setHover] = useState<Bucket>();
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const span = Math.max(1, to - from);
  const notLoadedUntil = loadedFrom(rows, from, truncated);
  const notLoadedPct = notLoadedUntil === undefined ? 0 : ((notLoadedUntil - from) / span) * 100;
  const positionPct =
    position === undefined || position < from || position > to ? undefined : ((position - from) / span) * 100;

  return (
    <div className="lx-histogram">
      <div className="lx-histogram__meta">
        <span>
          {hover
            ? `${formatUtc(hover.start)} UTC · ${hover.total.toLocaleString()} loaded`
            : `Loaded entries per ${stepLabel(stepMs)}`}
        </span>
        <span className="lx-histogram__legend">
          <i className="lx-swatch lx-swatch--error" /> Error <i className="lx-swatch lx-swatch--warn" /> Warn{' '}
          <i className="lx-swatch lx-swatch--other" /> Other
        </span>
      </div>
      <div className="lx-histogram__plot">
        <span className="lx-histogram__grid" style={{top: 0}} />
        <span className="lx-histogram__grid" style={{top: '50%'}} />
        <span className="lx-histogram__max">{max.toLocaleString()}</span>
        {notLoadedPct > 0 ? (
          <div
            className="lx-histogram__unloaded"
            style={{width: `${notLoadedPct}%`}}
            title="Older entries in this range were not loaded. Show more entries or narrow the search."
          >
            {notLoadedPct > 12 ? <span>Not loaded</span> : null}
          </div>
        ) : null}
        {positionPct === undefined ? null : (
          <div
            className="lx-histogram__position"
            style={{left: `${positionPct}%`}}
            title={`Viewing entries from ${formatUtc(position!)} UTC`}
          />
        )}
        {overlay}
        <svg
          className="lx-histogram__chart"
          viewBox={`0 0 100 ${HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Loaded entries over time"
          onMouseLeave={() => setHover(undefined)}
        >
          {buckets.map((bucket) => {
            // Placed on the same time axis as the metric lanes and job markers.
            const left = Math.max(0, xPct(bucket.start, from, to));
            const width = Math.max(0, Math.min(100, xPct(bucket.end, from, to)) - left);
            let y = HEIGHT;
            const segments = (['other', 'warn', 'error'] as Group[]).map((group) => {
              const h = (bucket.counts[group] / max) * (HEIGHT - 2);
              y -= h;
              return h > 0 ? (
                <rect
                  key={group}
                  className={`lx-bar lx-bar--${group}`}
                  x={left + width * 0.1}
                  y={y}
                  width={width * 0.8}
                  height={h}
                />
              ) : null;
            });
            return (
              <g
                key={bucket.start}
                onMouseEnter={() => setHover(bucket)}
                onClick={() => bucket.total && onSelectRange(bucket.start, bucket.end)}
              >
                <rect className="lx-bar-hit" x={left} y={0} width={width} height={HEIGHT} />
                {bucket.total === 0 && bucket.end > (notLoadedUntil ?? from) ? (
                  <rect className="lx-bar-empty" x={left + width * 0.1} y={HEIGHT - 1} width={width * 0.8} height={1} />
                ) : null}
                {segments}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="lx-histogram__axis">
        <span>{formatUtc(from)}</span>
        {TICKS.map((t) => (
          <span key={t} className="lx-histogram__tick" style={{left: `${t * 100}%`}}>
            {tickLabel(from + span * t, span)}
          </span>
        ))}
        <span>{formatUtc(to)} UTC</span>
      </div>
    </div>
  );
}
