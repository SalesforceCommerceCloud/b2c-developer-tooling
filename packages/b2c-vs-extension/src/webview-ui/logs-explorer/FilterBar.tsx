/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Severity toggles, filter chips, and the "Add filter" popover.
import * as React from 'react';
import {useEffect, useRef, useState} from 'react';
import {FILTER_FIELD_LABELS, type ExplorerFilter, type ExplorerFilterField} from './protocol.js';

export const LEVELS = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'] as const;

interface Props {
  filters: ExplorerFilter[];
  levels: string[];
  onFiltersChange: (filters: ExplorerFilter[]) => void;
  onLevelsChange: (levels: string[]) => void;
  /** Known values by field, for the value picker. */
  values: Partial<Record<ExplorerFilterField, string[]>>;
}

export function FilterBar({filters, levels, onFiltersChange, onLevelsChange, values}: Props) {
  const toggleLevel = (level: string) =>
    onLevelsChange(levels.includes(level) ? levels.filter((l) => l !== level) : [...levels, level]);

  return (
    <div className="lx-filters">
      <div className="lx-levels" role="group" aria-label="Severity">
        {LEVELS.map((level) => (
          <button
            key={level}
            type="button"
            className={`lx-level lx-level--${level}${levels.includes(level) ? ' is-on' : ''}`}
            aria-pressed={levels.includes(level)}
            onClick={() => toggleLevel(level)}
            title={levels.length === 0 ? 'All severities are included' : undefined}
          >
            {level}
          </button>
        ))}
      </div>
      <div className="lx-chips">
        {filters.map((filter, i) => (
          <span
            key={`${filter.field}:${filter.value}:${filter.exclude}`}
            className={`lx-chip${filter.exclude ? ' lx-chip--not' : ''}`}
          >
            <button
              type="button"
              className="lx-chip__op"
              title={filter.exclude ? 'Excluded. Click to include' : 'Included. Click to exclude'}
              onClick={() => onFiltersChange(filters.map((f, j) => (j === i ? {...f, exclude: !f.exclude} : f)))}
            >
              {filter.exclude ? 'NOT' : 'IS'}
            </button>
            <span className="lx-chip__field">{FILTER_FIELD_LABELS[filter.field]}</span>
            <span className="lx-chip__value" title={filter.value}>
              {filter.value}
            </span>
            <button
              type="button"
              className="lx-chip__remove"
              aria-label={`Remove ${FILTER_FIELD_LABELS[filter.field]} filter`}
              onClick={() => onFiltersChange(filters.filter((_, j) => j !== i))}
            >
              <span className="ic ic-close" aria-hidden />
            </button>
          </span>
        ))}
        <AddFilter values={values} onAdd={(filter) => onFiltersChange([...filters, filter])} />
        {filters.length > 0 ? (
          <button type="button" className="lx-link" onClick={() => onFiltersChange([])}>
            Clear filters
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AddFilter({onAdd, values}: {onAdd: (filter: ExplorerFilter) => void; values: Props['values']}) {
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<ExplorerFilterField>('category');
  const [value, setValue] = useState('');
  const [exclude, setExclude] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    valueRef.current?.focus();
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const known = values[field] ?? [];
  const submit = () => {
    const values = value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    for (const v of values) onAdd({field, value: v, exclude});
    setValue('');
    setOpen(false);
  };

  return (
    <div className="lx-add" ref={rootRef}>
      <button type="button" className="btn-ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="ic ic-plus" aria-hidden />
        Filter
      </button>
      {open ? (
        <form
          className="lx-popover lx-add__popover"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        >
          <div className="lx-add__row">
            <select
              className="select"
              value={field}
              onChange={(e) => setField(e.currentTarget.value as ExplorerFilterField)}
            >
              {(Object.keys(FILTER_FIELD_LABELS) as ExplorerFilterField[]).map((f) => (
                <option key={f} value={f}>
                  {FILTER_FIELD_LABELS[f]}
                </option>
              ))}
            </select>
            <select
              className="select lx-add__op"
              value={exclude ? 'not' : 'is'}
              onChange={(e) => setExclude(e.currentTarget.value === 'not')}
            >
              <option value="is">is</option>
              <option value="not">is not</option>
            </select>
          </div>
          <input
            ref={valueRef}
            className="input"
            list="lx-add-values"
            value={value}
            placeholder={field === 'category' ? 'custom.payments, job' : 'Value (comma-separate several)'}
            onChange={(e) => setValue(e.currentTarget.value)}
          />
          <datalist id="lx-add-values">
            {known.slice(0, 50).map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <div className="hint">
            {field === 'category' || field === 'thread'
              ? 'Matches whole words. Several values match any of them.'
              : 'Matches the exact ID. Several values match any of them.'}
          </div>
          <div className="lx-add__actions">
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={!value.trim()}>
              Add
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
