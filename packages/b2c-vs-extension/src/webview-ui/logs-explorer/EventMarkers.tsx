/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Job runs drawn as vertical markers over a chart's plot
// area. A job marker spans the run; clicking it searches that job's logs over
// the run.
import * as React from 'react';
import {useState} from 'react';
import {groupEvents, xPct, type EventGroup} from './chart-geometry.js';
import {formatUtc} from './time.js';
import type {ExplorerEvent} from './protocol.js';

const MAX_LISTED = 6;
const TIP_WIDTH = 300;

/** Tooltip that appears at once and follows the pointer (a native `title` waits about a second). */
function Tip({at, group}: {at: {x: number; y: number}; group: EventGroup}) {
  const flip = at.x + TIP_WIDTH + 24 > window.innerWidth;
  const style: React.CSSProperties = {
    top: at.y + 16,
    ...(flip ? {right: Math.max(4, window.innerWidth - at.x + 12)} : {left: at.x + 12}),
  };
  const events = group.events;
  return (
    <div className="lx-tip" style={style} role="tooltip">
      {events.slice(0, MAX_LISTED).map((e) => (
        <div key={e.id} className="lx-tip__row">
          <span className={`lx-event-dot lx-event--${e.status}`} />
          <strong>{e.label}</strong>
          <span className="muted">{formatUtc(e.at)} UTC</span>
          <div className="lx-tip__detail">{e.detail}</div>
        </div>
      ))}
      {events.length > MAX_LISTED ? <div className="muted">+{events.length - MAX_LISTED} more</div> : null}
      <div className="lx-tip__hint muted">
        {events.length === 1
          ? "Click to search this run's logs"
          : 'Click to search the first run; zoom in to separate them'}
      </div>
    </div>
  );
}

interface Props {
  events: ExplorerEvent[];
  from: number;
  onSelect: (event: ExplorerEvent) => void;
  to: number;
}

export function EventMarkers({events, from, onSelect, to}: Props) {
  const groups = groupEvents(events, from, to);
  const [tip, setTip] = useState<{at: {x: number; y: number}; id: string}>();
  const shown = tip && groups.find((g) => g.events[0].id === tip.id);
  return (
    <div className="lx-events" aria-label="Job runs">
      {groups.map((group) => {
        const left = xPct(group.at, from, to);
        const width = group.events.length === 1 ? Math.max(0, xPct(group.end, from, to) - left) : 0;
        const first = group.events[0];
        // A run too short to show its length is a single line at its start.
        const point = width <= 0.4;
        return (
          <button
            key={first.id}
            type="button"
            className={`lx-event lx-event--${group.status}${point ? ' lx-event--point' : ''}`}
            style={{left: `${left}%`, width: point ? undefined : `${Math.min(width, 100 - left)}%`}}
            // A group of several searches the first; zoom in to separate them.
            onClick={(e) => {
              e.stopPropagation();
              onSelect(first);
            }}
            onMouseMove={(e) => {
              e.stopPropagation();
              setTip({id: first.id, at: {x: e.clientX, y: e.clientY}});
            }}
            onMouseLeave={() => setTip(undefined)}
            onBlur={() => setTip(undefined)}
            onMouseDown={(e) => e.stopPropagation()}
          />
        );
      })}
      {tip && shown ? <Tip at={tip.at} group={shown} /> : null}
    </div>
  );
}

/** What the job markers mean: a line (or band, for a long run) coloured by outcome. */
export function EventLegend() {
  return (
    <span
      className="lx-event-legend"
      title="Job runs on the charts. A band shows a run's length; a short run is a single line."
    >
      Jobs
      <span className="lx-event-legend__item">
        <i className="lx-event-dot lx-event--ok" /> finished
      </span>
      <span className="lx-event-legend__item">
        <i className="lx-event-dot lx-event--error" /> failed
      </span>
      <span className="lx-event-legend__item">
        <i className="lx-event-dot lx-event--running" /> running
      </span>
    </span>
  );
}
