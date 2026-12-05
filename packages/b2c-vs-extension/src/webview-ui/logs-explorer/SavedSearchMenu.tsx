/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Saved and recent searches: save the current search, run a saved or recent
// one over the current time range, or delete a saved one.
import * as React from 'react';
import {useEffect, useRef, useState} from 'react';
import {describeQuery} from './saved-searches.js';
import type {LogSearchQuery, SavedLogSearch} from './protocol.js';

interface Props {
  onApply: (query: LogSearchQuery) => void;
  onDelete: (id: string) => void;
  onSave: () => void;
  recent: LogSearchQuery[];
  saved: SavedLogSearch[];
}

export function SavedSearchMenu({onApply, onDelete, onSave, recent, saved}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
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

  const apply = (query: LogSearchQuery) => {
    setOpen(false);
    onApply(query);
  };

  return (
    <div className="lx-saved" ref={rootRef}>
      <button
        type="button"
        className="btn btn-secondary lx-saved__button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Saved and recent searches"
        aria-label="Saved and recent searches"
      >
        <span className="ic ic-bookmark" aria-hidden />
        <span className="ic ic-arrow-down" aria-hidden />
      </button>
      {open ? (
        <div className="lx-popover lx-saved__popover" role="menu" aria-label="Saved searches">
          <button
            type="button"
            className="lx-saved__item lx-saved__save"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSave();
            }}
          >
            <span className="ic ic-plus" aria-hidden />
            Save this search…
          </button>
          <div className="lx-saved__heading">Saved</div>
          {saved.length === 0 ? (
            <div className="lx-saved__empty hint">No saved searches yet.</div>
          ) : (
            saved.map((s) => (
              <div key={s.id} className="lx-saved__row">
                <button
                  type="button"
                  className="lx-saved__item"
                  role="menuitem"
                  onClick={() => apply(s)}
                  title={describeQuery(s)}
                >
                  <span className="lx-saved__name">
                    {s.name}
                    {s.scope === 'shared' ? <span className="lx-saved__tag">Shared</span> : null}
                  </span>
                  <span className="lx-saved__detail">{describeQuery(s)}</span>
                </button>
                <button
                  type="button"
                  className="lx-icon-btn"
                  title={`Delete "${s.name}"`}
                  aria-label={`Delete "${s.name}"`}
                  onClick={() => onDelete(s.id)}
                >
                  <span className="ic ic-close" aria-hidden />
                </button>
              </div>
            ))
          )}
          {recent.length > 0 ? (
            <>
              <div className="lx-saved__heading">Recent</div>
              {recent.map((q, i) => (
                <button
                  key={i}
                  type="button"
                  className="lx-saved__item"
                  role="menuitem"
                  onClick={() => apply(q)}
                  title="Run over the current time range"
                >
                  <span className="lx-saved__detail lx-saved__detail--strong">{describeQuery(q)}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
