/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Virtualized list of entries: only the visible rows are rendered, so
// thousands of entries scroll smoothly. Arrow keys move the selection.
import * as React from 'react';
import {useEffect, useRef} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {formatRowTime, relativeTime} from './time.js';
import type {ExplorerRow} from './protocol.js';

interface Props {
  /** Shown after the last row, e.g. a "Load older entries" button. */
  footer?: React.ReactNode;
  now: number;
  /** Called when the last rows scroll into view. */
  onEndReached?: () => void;
  /** Called with the row at the top of the view as the list scrolls. */
  onTopRowChange?: (row: ExplorerRow | undefined) => void;
  onOpen: (row: ExplorerRow) => void;
  onSelect: (row: ExplorerRow) => void;
  rows: ExplorerRow[];
  selectedKey?: string;
  wrap: boolean;
}

const FOOTER_HEIGHT = 44;
/** Load the next page this many rows before the end. */
const END_THRESHOLD = 20;

export function LogList({footer, now, onEndReached, onOpen, onSelect, onTopRowChange, rows, selectedKey, wrap}: Props) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => (wrap ? 58 : 40),
    overscan: 12,
    getItemKey: (index) => rows[index].key,
  });

  useEffect(() => virtualizer.measure(), [wrap]);

  const items = virtualizer.getVirtualItems();
  const lastIndex = items.at(-1)?.index ?? -1;
  useEffect(() => {
    if (onEndReached && rows.length > 0 && lastIndex >= rows.length - END_THRESHOLD) onEndReached();
  }, [lastIndex, rows.length, onEndReached]);

  const scrollOffset = virtualizer.scrollOffset ?? 0;
  const topIndex = virtualizer.getVirtualItemForOffset(scrollOffset)?.index ?? 0;
  const topRow = rows[topIndex];
  useEffect(() => onTopRowChange?.(topRow), [topRow, onTopRowChange]);
  /** Past the first screen of entries: offer a way back to the newest. */
  const scrolledAway = scrollOffset > (parentRef.current?.clientHeight ?? 600);

  const backToNewest = () => {
    virtualizer.scrollToOffset(0);
    if (rows[0]) onSelect(rows[0]);
    parentRef.current?.focus();
  };

  const selectedIndex = rows.findIndex((r) => r.key === selectedKey);

  useEffect(() => {
    if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, {align: 'auto'});
  }, [selectedIndex]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (rows.length === 0) return;
    const move = (index: number) => {
      event.preventDefault();
      onSelect(rows[Math.max(0, Math.min(rows.length - 1, index))]);
    };
    if (event.key === 'ArrowDown' || event.key === 'j') move(selectedIndex + 1);
    else if (event.key === 'ArrowUp' || event.key === 'k') move(Math.max(0, selectedIndex - 1));
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(rows.length - 1);
    else if (event.key === 'PageDown') move(selectedIndex + 10);
    else if (event.key === 'PageUp') move(selectedIndex - 10);
    else if (event.key === 'Enter' && selectedIndex >= 0) {
      event.preventDefault();
      onOpen(rows[selectedIndex]);
    }
  };

  return (
    <div className="lx-list-wrap">
      <div
        ref={parentRef}
        className="lx-list"
        tabIndex={0}
        role="listbox"
        aria-label="Log entries"
        aria-activedescendant={selectedKey ? `lx-row-${selectedIndex}` : undefined}
        onKeyDown={onKeyDown}
      >
        <div style={{height: virtualizer.getTotalSize() + (footer ? FOOTER_HEIGHT : 0), position: 'relative'}}>
          {items.map((item) => {
            const row = rows[item.index];
            return (
              <div
                key={item.key}
                id={`lx-row-${item.index}`}
                data-index={item.index}
                ref={virtualizer.measureElement}
                role="option"
                aria-selected={row.key === selectedKey}
                className={`lx-row lx-row--${row.level}${row.key === selectedKey ? ' is-selected' : ''}${wrap ? ' is-wrapped' : ''}`}
                style={{transform: `translateY(${item.start}px)`}}
                onClick={() => onSelect(row)}
                onDoubleClick={() => onOpen(row)}
              >
                <div className="lx-row__head">
                  <span className="lx-row__time" title={`${row.timestamp} · ${relativeTime(row.timestampMs, now)}`}>
                    {formatRowTime(row.timestampMs)}
                  </span>
                  <span className={`lx-badge lx-badge--${row.level}`}>{row.level}</span>
                  {row.category ? (
                    <span className="lx-row__category" title={row.category}>
                      {row.category}
                    </span>
                  ) : null}
                  {row.stackTraceId ? (
                    <span className="lx-row__tag" title="Has a stack trace">
                      stack
                    </span>
                  ) : null}
                </div>
                <div className="lx-row__message">{wrap ? row.message.slice(0, 600) : row.summary}</div>
              </div>
            );
          })}
          {footer ? (
            <div className="lx-list__footer" style={{transform: `translateY(${virtualizer.getTotalSize()}px)`}}>
              {footer}
            </div>
          ) : null}
        </div>
      </div>
      {scrolledAway ? (
        <button
          type="button"
          className="btn lx-back-to-newest"
          onClick={backToNewest}
          title="Back to the newest entry (Home)"
        >
          <span aria-hidden>↑</span> Newest
        </button>
      ) : null}
    </div>
  );
}
