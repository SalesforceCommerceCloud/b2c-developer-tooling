/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Geometry for the metric lanes and event track, shared by the charts so they
// line up with the entry histogram. No DOM, so it is unit tested.
import type {ExplorerEvent} from './protocol.js';

/** Position of `time` across [from, to], in percent (0–100, unclamped). */
export function xPct(time: number, from: number, to: number): number {
  return ((time - from) / Math.max(1, to - from)) * 100;
}

/** The usual gap between points: the median spacing. */
export function typicalStep(points: Array<[number, number]>): number {
  if (points.length < 2) return 60_000;
  const gaps: number[] = [];
  for (let i = 1; i < points.length; i++) gaps.push(points[i][0] - points[i - 1][0]);
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor((gaps.length - 1) / 2)] || 60_000;
}

/**
 * An SVG path for a line in a `100 × height` view box. Intervals without data
 * are absent from the Metrics API, not zero, so a gap over twice the usual
 * spacing breaks the line instead of joining across it. A point with no
 * neighbor is drawn as a short flat segment so it stays visible.
 */
export function linePath(
  points: Array<[number, number]>,
  options: {from: number; height: number; max: number; min?: number; to: number},
): string {
  const {from, height, max, to} = options;
  const min = options.min ?? 0;
  const range = max - min || 1;
  const step = typicalStep(points);
  const y = (value: number) => (height - 1 - ((value - min) / range) * (height - 2)).toFixed(2);
  const x = (time: number) => xPct(time, from, to).toFixed(3);
  const parts: string[] = [];
  let runStart = -1;
  for (let i = 0; i < points.length; i++) {
    const [time, value] = points[i];
    const breaks = i === 0 || time - points[i - 1][0] > step * 2;
    if (breaks) {
      // Close a run of one point with a stub.
      if (runStart === i - 1 && i > 0) parts.push(`h0.4`);
      parts.push(`M${x(time)} ${y(value)}`);
      runStart = i;
    } else {
      parts.push(`L${x(time)} ${y(value)}`);
    }
  }
  if (runStart === points.length - 1 && points.length > 0) parts.push('h0.4');
  return parts.join(' ');
}

/** Index of the point nearest `time`, if one is within `withinMs`. */
export function nearestPoint(points: Array<[number, number]>, time: number, withinMs: number): number | undefined {
  let best: number | undefined;
  let bestGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const gap = Math.abs(points[i][0] - time);
    if (gap < bestGap) {
      best = i;
      bestGap = gap;
    }
  }
  return best !== undefined && bestGap <= withinMs ? best : undefined;
}

/** The largest value across series, for a lane's scale. */
export function laneMax(series: Array<{points: Array<[number, number]>}>): number {
  let max = 0;
  for (const s of series) for (const [, value] of s.points) if (value > max) max = value;
  return max;
}

/** A range to zoom into around `time`: a twelfth of the current one, at least five minutes, ending by `now`. */
export function zoomAround(time: number, from: number, to: number, now: number): {from: number; to: number} {
  const width = Math.max(5 * 60_000, (to - from) / 12);
  let start = time - width / 2;
  let end = time + width / 2;
  if (end > now) {
    start -= end - now;
    end = now;
  }
  return {from: Math.round(start), to: Math.round(end)};
}

/** Events that fall close together on the track, shown as one marker. */
export interface EventGroup {
  at: number;
  end: number;
  events: ExplorerEvent[];
  status: ExplorerEvent['status'];
}

const STATUS_RANK: Record<ExplorerEvent['status'], number> = {error: 2, running: 1, ok: 0};

/** Groups events into at most `slots` markers across [from, to]. */
export function groupEvents(events: ExplorerEvent[], from: number, to: number, slots = 90): EventGroup[] {
  const width = Math.max(1, to - from) / slots;
  const groups = new Map<number, EventGroup>();
  for (const event of events) {
    if (event.at < from || event.at > to) continue;
    const slot = Math.min(slots - 1, Math.floor((event.at - from) / width));
    const group = groups.get(slot);
    if (!group) {
      groups.set(slot, {
        at: event.at,
        end: event.end ?? event.at,
        events: [event],
        status: event.status,
      });
      continue;
    }
    group.events.push(event);
    group.at = Math.min(group.at, event.at);
    group.end = Math.max(group.end, event.end ?? event.at);
    if (STATUS_RANK[event.status] > STATUS_RANK[group.status]) group.status = event.status;
  }
  return [...groups.values()].sort((a, b) => a.at - b.at);
}
