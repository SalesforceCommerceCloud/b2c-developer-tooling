/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Time range helpers for the Logs Explorer. Times are shown and entered in UTC,
// matching the log entries.

/** How far back the Logs API keeps entries. */
export const RETENTION_MS = 15 * 24 * 60 * 60 * 1000;
/** Kept inside the retention so a range chosen at the edge still works. */
const RETENTION_MARGIN_MS = 5 * 60 * 1000;

export const TIME_PRESETS: ReadonlyArray<{label: string; short: string; value: string}> = [
  {value: '15m', label: 'Last 15 minutes', short: '15m'},
  {value: '1h', label: 'Last hour', short: '1h'},
  {value: '4h', label: 'Last 4 hours', short: '4h'},
  {value: '24h', label: 'Last 24 hours', short: '24h'},
  {value: '3d', label: 'Last 3 days', short: '3d'},
  {value: '7d', label: 'Last 7 days', short: '7d'},
  {value: '15d', label: 'Last 15 days', short: '15d'},
];

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `YYYY-MM-DDTHH:mm:ss` in UTC, the value format of a datetime-local input. */
export function toUtcInput(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

/** Reads a datetime-local value as UTC. */
export function fromUtcInput(value: string): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(`${value.length === 16 ? `${value}:00` : value}Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

/** Earliest time a search can start. */
export function earliestStart(now: number): number {
  return now - RETENTION_MS + RETENTION_MARGIN_MS;
}

/** Why a custom range can't be searched, or undefined when it can. */
export function validateRange(from: number | undefined, to: number | undefined, now: number): string | undefined {
  if (from === undefined || to === undefined) return 'Enter a start and end time.';
  if (from >= to) return 'The start must be before the end.';
  if (to > now + 60_000) return 'The end can’t be in the future.';
  if (from < earliestStart(now)) return 'Logs are kept for 15 days. Choose a later start.';
  return undefined;
}

/** `MM-DD HH:mm:ss.SSS` in UTC, for list rows. */
export function formatRowTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;
}

/** `YYYY-MM-DD HH:mm:ss` in UTC. */
export function formatUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/** "6 seconds ago", "3 hours ago". */
export function relativeTime(ms: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  const units: Array<[number, string]> = [
    [86_400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [size, unit] of units) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    }
  }
  return seconds <= 1 ? 'just now' : `${seconds} seconds ago`;
}

/** Label for the time range button. */
export function rangeLabel(range: {from?: string; to?: string; window?: string}): string {
  if (range.from || range.to) {
    const from = range.from ? formatUtc(Date.parse(range.from)) : '…';
    const to = range.to ? formatUtc(Date.parse(range.to)) : 'now';
    return `${from} → ${to} UTC`;
  }
  return TIME_PRESETS.find((p) => p.value === range.window)?.label ?? 'Last hour';
}

/**
 * The oldest loaded time for the status line: `HH:mm:ss` when it is on the
 * same UTC day as `reference`, else `MM-DD HH:mm`.
 */
export function formatLoadedEdge(ms: number, reference: number): string {
  const iso = new Date(ms).toISOString();
  const sameDay = iso.slice(0, 10) === new Date(reference).toISOString().slice(0, 10);
  return sameDay ? iso.slice(11, 19) : `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
}
