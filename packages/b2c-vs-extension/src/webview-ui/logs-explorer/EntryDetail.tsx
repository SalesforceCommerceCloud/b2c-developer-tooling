/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Details of the selected entry: every field with include/exclude filter
// actions, and the full message.
import * as React from 'react';
import {formatUtc, relativeTime} from './time.js';
import {FILTER_FIELD_LABELS, type ExplorerFilterField, type ExplorerRow} from './protocol.js';

interface Props {
  now: number;
  onClose: () => void;
  onCopy: (text: string) => void;
  onFilter: (field: ExplorerFilterField, value: string, exclude: boolean) => void;
  onOpen: (row: ExplorerRow) => void;
  onStackTrace: (stackTraceId: string) => void;
  row: ExplorerRow;
}

const FIELDS: ExplorerFilterField[] = ['category', 'thread', 'requestId', 'sessionId', 'activityId', 'externalId'];

export function EntryDetail({now, onClose, onCopy, onFilter, onOpen, onStackTrace, row}: Props) {
  return (
    <div className="lx-detail">
      <div className="lx-detail__bar">
        <span className={`lx-badge lx-badge--${row.level}`}>{row.level}</span>
        <span className="lx-detail__time" title={row.timestamp}>
          {formatUtc(row.timestampMs)} UTC <span className="muted">· {relativeTime(row.timestampMs, now)}</span>
        </span>
        <span className="lx-spacer" />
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
      <pre className="lx-message">{row.message}</pre>
    </div>
  );
}
