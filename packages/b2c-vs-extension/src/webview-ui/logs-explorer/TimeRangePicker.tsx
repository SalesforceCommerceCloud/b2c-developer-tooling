/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Time range button and popover: presets, or a start and end in UTC limited
// to the 15 days the Logs API keeps.
import * as React from 'react';
import {useEffect, useRef, useState} from 'react';
import {earliestStart, fromUtcInput, rangeLabel, TIME_PRESETS, toUtcInput, validateRange} from './time.js';

export interface TimeRange {
  from?: string;
  to?: string;
  window?: string;
}

interface Props {
  onChange: (range: TimeRange) => void;
  value: TimeRange;
}

export function TimeRangePicker({onChange, value}: Props) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [now, setNow] = useState(Date.now());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const current = Date.now();
    setNow(current);
    const presetMs = TIME_PRESETS.findIndex((p) => p.value === value.window);
    const end = value.to ? Date.parse(value.to) : current;
    const start = value.from ? Date.parse(value.from) : end - windowMs(presetMs >= 0 ? value.window! : '1h');
    setFrom(toUtcInput(Math.max(start, earliestStart(current))));
    setTo(toUtcInput(end));
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const fromMs = fromUtcInput(from);
  const toMs = fromUtcInput(to);
  const error = validateRange(fromMs, toMs, now);
  const custom = Boolean(value.from || value.to);

  return (
    <div className="lx-time" ref={rootRef}>
      <button
        type="button"
        className="btn btn-secondary lx-time__button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Time range (UTC)"
      >
        <span className="lx-clock" aria-hidden />
        <span>{rangeLabel(value)}</span>
        <span className="ic ic-arrow-down" aria-hidden />
      </button>
      {open ? (
        <div className="lx-popover lx-time__popover" role="dialog" aria-label="Time range">
          <div className="lx-time__presets">
            {TIME_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                className={`lx-time__preset${!custom && value.window === preset.value ? ' is-active' : ''}`}
                onClick={() => {
                  onChange({window: preset.value});
                  setOpen(false);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <form
            className="lx-time__custom"
            onSubmit={(event) => {
              event.preventDefault();
              if (error || fromMs === undefined || toMs === undefined) return;
              onChange({from: new Date(fromMs).toISOString(), to: new Date(Math.min(toMs, Date.now())).toISOString()});
              setOpen(false);
            }}
          >
            <div className="lx-time__title">Between (UTC)</div>
            <label>
              <span>From</span>
              <input
                type="datetime-local"
                className="input"
                step={1}
                min={toUtcInput(earliestStart(now))}
                max={toUtcInput(now)}
                value={from}
                onChange={(e) => setFrom(e.currentTarget.value)}
              />
            </label>
            <label>
              <span>To</span>
              <input
                type="datetime-local"
                className="input"
                step={1}
                min={from || toUtcInput(earliestStart(now))}
                max={toUtcInput(now)}
                value={to}
                onChange={(e) => setTo(e.currentTarget.value)}
              />
            </label>
            <div className="lx-time__quick">
              <button type="button" className="lx-link" onClick={() => setTo(toUtcInput(Date.now()))}>
                End now
              </button>
            </div>
            {error ? (
              <div className="lx-time__error">{error}</div>
            ) : (
              <div className="hint">Logs are kept for 15 days.</div>
            )}
            <div className="lx-time__actions">
              <button type="submit" className="btn btn-primary" disabled={Boolean(error)}>
                Apply
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function windowMs(window: string): number {
  const match = /^(\d+)([mhd])$/.exec(window);
  if (!match) return 60 * 60 * 1000;
  const unit = {m: 60_000, h: 3_600_000, d: 86_400_000}[match[2] as 'd' | 'h' | 'm'];
  return Number(match[1]) * unit;
}
