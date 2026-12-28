/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Details of the selected entry: every field with include/exclude filter
// actions, and the full message with its cartridge paths linked to the
// workspace files.
import * as React from 'react';
import {formatUtc, relativeTime} from './time.js';
import {EntryContext} from './EntryContext.js';
import {
  FILTER_FIELD_LABELS,
  type EntryMetricsContext,
  type ExplorerFilterField,
  type ExplorerRow,
  type ExplorerSourceRef,
  type LogSearchQuery,
} from './protocol.js';

interface Props {
  /** Metrics around the entry and the job run behind it, when there are any. */
  around?: EntryMetricsContext;
  now: number;
  onClose: () => void;
  onCopy: (text: string) => void;
  onFilter: (field: ExplorerFilterField, value: string, exclude: boolean) => void;
  onOpen: (row: ExplorerRow) => void;
  onOpenSource: (ref: ExplorerSourceRef) => void;
  onPeekFrames: (row: ExplorerRow) => void;
  onShowJob?: (query: LogSearchQuery) => void;
  onStackTrace: (stackTraceId: string) => void;
  row: ExplorerRow;
}

const FIELDS: ExplorerFilterField[] = ['category', 'thread', 'requestId', 'sessionId', 'activityId', 'externalId'];

export function EntryDetail({
  around,
  now,
  onClose,
  onCopy,
  onFilter,
  onOpen,
  onOpenSource,
  onPeekFrames,
  onShowJob,
  onStackTrace,
  row,
}: Props) {
  const frames = (row.sources ?? []).filter((s) => s.local && s.line !== undefined).length;
  return (
    <div className="lx-detail">
      <div className="lx-detail__bar">
        <span className={`lx-badge lx-badge--${row.level}`}>{row.level}</span>
        <span className="lx-detail__time" title={row.timestamp}>
          {formatUtc(row.timestampMs)} UTC <span className="muted">· {relativeTime(row.timestampMs, now)}</span>
        </span>
        <span className="lx-spacer" />
        {frames > 0 ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => onPeekFrames(row)}
            title="Step through the stack frames that are in this workspace"
          >
            Peek frames
          </button>
        ) : null}
        <button
          type="button"
          className="btn-ghost"
          onClick={() => onOpen(row)}
          title="Open in a read-only editor (Enter)"
        >
          <span className="ic ic-code" aria-hidden />
          Open
        </button>
        <button type="button" className="btn-ghost" onClick={() => onCopy(row.message)} title="Copy the message">
          Copy
        </button>
        <button
          type="button"
          className="lx-icon-btn"
          onClick={onClose}
          title="Close details"
          aria-label="Close details"
        >
          <span className="ic ic-close" aria-hidden />
        </button>
      </div>
      <dl className="lx-fields">
        {FIELDS.map((field) => {
          const value = row[field];
          if (!value) return null;
          return (
            <React.Fragment key={field}>
              <dt>{FILTER_FIELD_LABELS[field]}</dt>
              <dd>
                <span className="lx-fields__value">{value}</span>
                <span className="lx-fields__actions">
                  <button
                    type="button"
                    className="lx-icon-btn"
                    title={`Only entries with this ${FILTER_FIELD_LABELS[field]}`}
                    onClick={() => onFilter(field, value, false)}
                  >
                    <span className="ic ic-plus" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="lx-icon-btn"
                    title={`Exclude entries with this ${FILTER_FIELD_LABELS[field]}`}
                    onClick={() => onFilter(field, value, true)}
                  >
                    <span className="lx-minus" aria-hidden />
                  </button>
                  <button type="button" className="lx-icon-btn" title="Copy" onClick={() => onCopy(value)}>
                    <span className="lx-copy" aria-hidden />
                  </button>
                </span>
              </dd>
            </React.Fragment>
          );
        })}
        {row.stackTraceId ? (
          <>
            <dt>Stack trace ID</dt>
            <dd>
              <span className="lx-fields__value">{row.stackTraceId}</span>
              <span className="lx-fields__actions lx-fields__actions--visible">
                <button type="button" className="lx-link" onClick={() => onStackTrace(row.stackTraceId!)}>
                  Same stack trace
                </button>
              </span>
            </dd>
          </>
        ) : null}
      </dl>
      {around && around.key === row.key ? (
        <EntryContext context={around} onShowJob={(query) => onShowJob?.(query)} />
      ) : null}
      <pre className="lx-message">
        <MessageText message={row.message} sources={row.sources} onOpenSource={onOpenSource} />
      </pre>
    </div>
  );
}

/**
 * The message, with each cartridge path that is in the workspace as a link to
 * the file and line. Paths that are not in the workspace stay as text.
 */
export function MessageText({
  message,
  onOpenSource,
  sources,
}: {
  message: string;
  onOpenSource: (ref: ExplorerSourceRef) => void;
  sources?: ExplorerSourceRef[];
}) {
  if (!sources?.length) return <>{message}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const ref of sources) {
    if (ref.start < at) continue;
    if (ref.start > at) parts.push(message.slice(at, ref.start));
    const text = message.slice(ref.start, ref.locationEnd);
    if (ref.local) {
      const target = `${ref.local}${ref.line ? `:${ref.line}` : ''}`;
      parts.push(
        <a
          key={ref.start}
          href="#"
          className="lx-source"
          title={`Open ${target}`}
          onClick={(event) => {
            event.preventDefault();
            onOpenSource(ref);
          }}
        >
          {text}
        </a>,
      );
    } else {
      parts.push(
        <span key={ref.start} className="lx-source lx-source--missing" title="Not in this workspace">
          {text}
        </span>,
      );
    }
    at = ref.locationEnd;
  }
  parts.push(message.slice(at));
  return <>{parts}</>;
}
