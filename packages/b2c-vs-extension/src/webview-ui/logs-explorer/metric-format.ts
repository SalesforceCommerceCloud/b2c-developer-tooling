/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Formatting for Metrics API values. No DOM or VS Code imports, so the
// extension host (status bar) and the webview share it.

/** A metric value with its unit, compact enough for a chart label or the status bar. */
export function formatMetricValue(value: number, unit: string | undefined): string {
  const u = (unit ?? '').trim();
  if (u === 's' || u === 'seconds') return value < 1 ? `${round(value * 1000)} ms` : `${round(value)} s`;
  if (u === 'ms' || u === 'milliseconds') return value >= 1000 ? `${round(value / 1000)} s` : `${round(value)} ms`;
  if (u === '%' || u === 'percent') return `${round(value)}%`;
  return `${compact(value)}${u && !/^(count|requests?|calls?)$/i.test(u) ? ` ${u}` : ''}`;
}

/** `950`, `1.2K`, `3.4M`. */
export function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${round(value / 1e6)}M`;
  if (abs >= 1e4) return `${Math.round(value / 1e3)}K`;
  if (abs >= 1e3) return `${round(value / 1e3)}K`;
  return String(round(value));
}

/** Rounds to 3 significant figures, at most 2 decimals. */
function round(value: number): number {
  if (value === 0) return 0;
  const digits = Math.max(0, Math.min(2, 2 - Math.floor(Math.log10(Math.abs(value)))));
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** `1m`, `15m`, `2h`. */
export function formatStep(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)}h`;
  return `${Math.round(ms / 86_400_000)}d`;
}
