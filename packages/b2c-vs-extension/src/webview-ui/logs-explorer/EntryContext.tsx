/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// "Around this entry": the metrics for the part of the platform the entry's
// thread belongs to, 30 minutes either side, with the entry's time marked.
import * as React from 'react';
import {laneMax, linePath, xPct} from './chart-geometry.js';
import {formatMetricValue} from './metric-format.js';
import {formatUtc} from './time.js';
import type {EntryMetricFigure, EntryMetricsContext, LogSearchQuery} from './protocol.js';

const HEIGHT = 28;

function Figure({at, figure, from, to}: {at: number; figure: EntryMetricFigure; from: number; to: number}) {
  const {lane} = figure;
  const points = lane.series[0].points;
  const max = laneMax(lane.series);
  const elevated =
    figure.atEntry !== undefined &&
    figure.typical !== undefined &&
    figure.typical > 0 &&
    figure.atEntry >= figure.typical * 2;
  return (
    <div className="lx-around__figure">
      <div className="lx-around__label" title={lane.description}>
        {lane.title}
      </div>
      <div className="lx-around__spark">
        <span className="lx-around__at" style={{left: `${xPct(at, from, to)}%`}} />
        <svg
          viewBox={`0 0 100 ${HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${lane.title} around this entry`}
        >
          <path
            className="lx-line lx-series--0"
            d={linePath(points, {from, to, max, height: HEIGHT})}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="lx-around__value">
        {figure.atEntry === undefined ? (
          <span className="muted">no data</span>
        ) : (
          <>
            <strong className={elevated ? 'lx-around__elevated' : undefined}>
              {formatMetricValue(figure.atEntry, lane.unit)}
            </strong>
            {figure.typical === undefined ? null : (
              <span className="muted"> · typical {formatMetricValue(figure.typical, lane.unit)}</span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function EntryContext({
  context,
  onShowJob,
}: {
  context: EntryMetricsContext;
  onShowJob: (query: LogSearchQuery) => void;
}) {
  const {job} = context;
  return (
    <section className="lx-around">
      <h4 className="lx-around__title">
        Around this entry{' '}
        <span className="muted">
          · {context.dimension}
          {context.figures.length > 0 ? ', ±30 min' : ''}
        </span>
      </h4>
      {job ? (
        <div className="lx-around__job">
          <span className={`lx-event-dot lx-event--${job.status}`} />
          <span>
            Job <strong>{job.label}</strong> · {job.detail}
            <span className="muted"> · started {formatUtc(job.at)} UTC</span>
          </span>
          <button type="button" className="btn-ghost" onClick={() => onShowJob(job.query)}>
            Show this run
          </button>
        </div>
      ) : null}
      {context.figures.map((figure) => (
        <Figure key={figure.lane.metricId} figure={figure} at={context.at} from={context.from} to={context.to} />
      ))}
    </section>
  );
}
