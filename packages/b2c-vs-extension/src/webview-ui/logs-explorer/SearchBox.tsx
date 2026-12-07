/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Search box with an LCQL toggle. In LCQL mode it suggests fields, operators,
// and known category and thread values as you type (Ctrl+Space lists them).
import * as React from 'react';
import {useEffect, useRef, useState} from 'react';
import {lcqlCompletions, type LcqlCompletion} from './lcql.js';
import type {LcqlSuggestion} from './protocol.js';

interface Props {
  lcql: boolean;
  onChange: (value: string) => void;
  onLcqlChange: (lcql: boolean) => void;
  onSubmit: () => void;
  suggestions: LcqlSuggestion[];
  value: string;
  /** Known values by lowercase field name, for `category:` and `thread:`. */
  values: Record<string, string[]>;
}

const PLACEHOLDER_WORDS = 'Search the message and stack trace (all words must match)';
const PLACEHOLDER_LCQL = 'text:"timeout" AND NOT category:custom*   (Ctrl+Space for fields)';

export const SearchBox = React.forwardRef<HTMLInputElement, Props>(function SearchBox(
  {lcql, onChange, onLcqlChange, onSubmit, suggestions, value, values},
  forwardedRef,
) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [completion, setCompletion] = useState<LcqlCompletion>();
  const [active, setActive] = useState(0);

  const setRefs = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const refresh = (force = false) => {
    const input = inputRef.current;
    if (!lcql || !input || input.selectionStart !== input.selectionEnd) {
      setCompletion(undefined);
      return;
    }
    setCompletion(lcqlCompletions(input.value, input.selectionStart ?? 0, suggestions, {force, values}));
    setActive(0);
  };

  useEffect(() => {
    if (!lcql) setCompletion(undefined);
  }, [lcql]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({block: 'nearest'});
  }, [active, completion]);

  const accept = (item: LcqlSuggestion) => {
    const input = inputRef.current;
    if (!input || !completion) return;
    const caret = input.selectionStart ?? input.value.length;
    const next = input.value.slice(0, completion.from) + item.insert + input.value.slice(caret);
    const pos = completion.from + item.insert.length;
    onChange(next);
    setCompletion(undefined);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(pos, pos);
      // A field was inserted; offer its values when there are any.
      if (item.kind === 'field') setCompletion(lcqlCompletions(next, pos, suggestions, {values}));
    });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === ' ' && event.ctrlKey) {
      event.preventDefault();
      refresh(true);
      return;
    }
    if (completion) {
      const count = completion.items.length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.metaKey && !event.ctrlKey)) {
        event.preventDefault();
        accept(completion.items[active]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setCompletion(undefined);
        return;
      }
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className={`lx-search${lcql ? ' lx-search--lcql' : ''}`}>
      <button
        type="button"
        className={`lx-search__mode${lcql ? ' is-on' : ''}`}
        aria-pressed={lcql}
        title={lcql ? 'LCQL on: the search is a LogCenter query' : 'Turn on LCQL to write a LogCenter query'}
        onClick={() => {
          onLcqlChange(!lcql);
          inputRef.current?.focus();
        }}
      >
        LCQL
      </button>
      <div className="lx-search__field">
        <span className="ic ic-search lx-search__icon" aria-hidden />
        <input
          ref={setRefs}
          className="lx-search__input"
          value={value}
          placeholder={lcql ? PLACEHOLDER_LCQL : PLACEHOLDER_WORDS}
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-label="Search"
          aria-expanded={Boolean(completion)}
          aria-controls="lx-suggest"
          aria-activedescendant={completion ? `lx-suggest-${active}` : undefined}
          onChange={(e) => {
            onChange(e.currentTarget.value);
            requestAnimationFrame(() => refresh());
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setCompletion(undefined)}
          onClick={() => completion && refresh()}
        />
        {value ? (
          <button
            type="button"
            className="lx-icon-btn lx-search__clear"
            title="Clear"
            aria-label="Clear search"
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
          >
            <span className="ic ic-close" aria-hidden />
          </button>
        ) : null}
        {completion ? (
          <ul id="lx-suggest" ref={listRef} className="lx-suggest" role="listbox">
            {completion.items.map((item, i) => (
              <li
                key={`${item.kind}:${item.label}`}
                id={`lx-suggest-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'is-active' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  accept(item);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className={`lx-suggest__kind lx-suggest__kind--${item.kind}`}>{item.kind[0].toUpperCase()}</span>
                <span className="lx-suggest__label">{item.label}</span>
                <span className="lx-suggest__detail">{item.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
});
