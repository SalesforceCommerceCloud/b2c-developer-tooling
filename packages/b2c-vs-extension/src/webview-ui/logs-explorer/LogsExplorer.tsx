/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Logs Explorer app. The search bar, filters, and chart stay fixed at the top;
// the entry list and the selected entry scroll independently below.
import * as React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Spinner} from '../shared/components/Spinner.js';
import {postToHost, savedForm, savedView, saveForm, saveView, useHostMessages} from './bridge.js';
import {EntryDetail} from './EntryDetail.js';
import {entryJobRun} from './entry-thread.js';
import {EventLegend, EventMarkers} from './EventMarkers.js';
import {FilterBar} from './FilterBar.js';
import {zoomAround} from './chart-geometry.js';
import {Histogram} from './Histogram.js';
import {MetricsStrip} from './MetricsStrip.js';
import {appendPage} from './pages.js';
import {knownValues} from './lcql.js';
import {LogList} from './LogList.js';
import {applyQuery} from './saved-searches.js';
import {SavedSearchMenu} from './SavedSearchMenu.js';
import {SearchBox} from './SearchBox.js';
import {formatLoadedEdge} from './time.js';
import {TimeRangePicker, type TimeRange} from './TimeRangePicker.js';
import type {
  EntryMetricsContext,
  ExplorerEvent,
  ExplorerEvents,
  ExplorerFilter,
  ExplorerFilterField,
  ExplorerMetricCategory,
  ExplorerMetrics,
  MetricsAvailability,
  ExplorerInstanceOption,
  ExplorerResults,
  ExplorerRow,
  ExplorerSearchForm,
  LcqlSuggestion,
  LogSearchQuery,
  SavedLogSearch,
} from './protocol.js';

const COUNTS = [100, 200, 500, 1000, 2000];
const DEFAULT_FORM: ExplorerSearchForm = {levels: ['ERROR', 'FATAL'], window: '1h', count: 200, filters: []};

type Status = {kind: 'error'; message: string} | {kind: 'idle'} | {kind: 'loading'};
/** Loading the next page of the current results. */
type MoreStatus = {kind: 'error'; message: string} | {kind: 'idle'} | {kind: 'loading'};

export function LogsExplorer() {
  const [form, setForm] = useState<ExplorerSearchForm>(() => ({...DEFAULT_FORM, ...savedForm()}));
  const [instance, setInstance] = useState<string>();
  const [instanceKey, setInstanceKey] = useState('');
  /** The instance and configuration the charts are for; a change drops what was drawn. */
  const [target, setTarget] = useState('');
  const [instances, setInstances] = useState<ExplorerInstanceOption[]>([]);
  const [saved, setSaved] = useState<SavedLogSearch[]>([]);
  const [recent, setRecent] = useState<LogSearchQuery[]>([]);
  const [suggestions, setSuggestions] = useState<LcqlSuggestion[]>([]);
  const [results, setResults] = useState<ExplorerResults>();
  const [status, setStatus] = useState<Status>({kind: 'idle'});
  const [more, setMore] = useState<MoreStatus>({kind: 'idle'});
  const [topRow, setTopRow] = useState<ExplorerRow>();
  const [selectedKey, setSelectedKey] = useState<string>();
  const [wrap, setWrap] = useState(false);
  const [chart, setChart] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [view, setView] = useState(() => ({
    metrics: false,
    events: false,
    category: 'overall' as ExplorerMetricCategory,
    ...savedView(),
  }));
  const [metricsAllowed, setMetricsAllowed] = useState(true);
  const [metrics, setMetrics] = useState<ExplorerMetrics>();
  const [metricsStatus, setMetricsStatus] = useState<MetricsAvailability>({state: 'available'});
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [events, setEvents] = useState<ExplorerEvents>();
  const [around, setAround] = useState<EntryMetricsContext>();
  const [metricsNonce, setMetricsNonce] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const instanceKeyRef = useRef<string>();
  const targetRef = useRef<string>();
  const formRef = useRef(form);
  formRef.current = form;

  const search = useCallback((next: ExplorerSearchForm = formRef.current) => {
    saveForm(next);
    postToHost({type: 'search', form: next});
  }, []);

  /** Updates the form; `run` searches right away (filters, severity, time). */
  const update = (patch: Partial<ExplorerSearchForm>, run = false) => {
    const next = {...formRef.current, ...patch};
    setForm(next);
    saveForm(next);
    if (run) search(next);
  };

  /** Replaces the search with a saved or recent one and runs it. */
  const applySearch = (query: LogSearchQuery) => {
    const next = applyQuery(formRef.current, query);
    setForm(next);
    search(next);
  };

  useHostMessages((message) => {
    switch (message.type) {
      case 'context': {
        setInstance(message.instance);
        setInstanceKey(message.instanceKey);
        setMetricsAllowed(message.metrics);
        // Another instance was picked: search it with the same form.
        if (instanceKeyRef.current !== undefined && instanceKeyRef.current !== message.instanceKey) search();
        instanceKeyRef.current = message.instanceKey;
        const next = `${message.instanceKey}\u0000${message.generation}`;
        if (targetRef.current !== undefined && targetRef.current !== next) {
          // Charts, job runs, and entry figures were for the old instance or configuration.
          setMetrics(undefined);
          setEvents(undefined);
          setAround(undefined);
          setMetricsStatus({state: 'available'});
          setMetricsLoading(false);
        }
        targetRef.current = next;
        setTarget(next);
        setInstances(message.instances);
        setSuggestions(message.lcql);
        break;
      }
      case 'library':
        setSaved(message.saved);
        setRecent(message.recent);
        break;
      case 'apply':
        applySearch(message.query);
        break;
      case 'metrics':
        setMetrics(message.metrics);
        setMetricsLoading(false);
        break;
      case 'metricsStatus':
        setMetricsStatus(message.status);
        setMetricsLoading(Boolean(message.loading));
        if (message.status.state !== 'available') setMetrics(undefined);
        break;
      case 'events':
        setEvents(message.events);
        break;
      case 'entryMetrics':
        setAround(message.context);
        break;
      case 'loading':
        setStatus({kind: 'loading'});
        setMore({kind: 'idle'});
        break;
      case 'loadingMore':
        setMore({kind: 'loading'});
        break;
      case 'moreError':
        setMore({kind: 'error', message: message.message});
        break;
      case 'more':
        setResults((current) => (current ? appendPage(current, message.results) : message.results));
        setMore({kind: 'idle'});
        break;
      case 'error':
        setStatus({kind: 'error', message: message.message});
        break;
      case 'results':
        setNow(Date.now());
        setResults(message.results);
        setStatus({kind: 'idle'});
        setSelectedKey((key) => (message.results.rows.some((r) => r.key === key) ? key : message.results.rows[0]?.key));
        break;
    }
  });

  useEffect(() => {
    postToHost({type: 'ready'});
    search();
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rows = results?.rows ?? [];
  const loadMore = useCallback(() => postToHost({type: 'loadMore'}), []);
  const selected = rows.find((r) => r.key === selectedKey);

  const values = useMemo(() => {
    const byField: Partial<Record<ExplorerFilterField, string[]>> = {};
    for (const field of ['category', 'thread', 'requestId', 'sessionId', 'activityId', 'externalId'] as const) {
      byField[field] = knownValues(rows, (r) => r[field]);
    }
    return byField;
  }, [rows]);
  const lcqlValues = useMemo(() => ({category: values.category ?? [], thread: values.thread ?? []}), [values]);

  const addFilter = (field: ExplorerFilterField, value: string, exclude: boolean) => {
    const filters = (form.filters ?? []).filter((f) => !(f.field === field && f.value === value));
    update({filters: [...filters, {field, value, exclude}]}, true);
  };

  const time: TimeRange = {from: form.from, to: form.to, window: form.window};
  const fromMs = results ? Date.parse(results.from) : 0;
  const toMs = results ? Date.parse(results.to) : 0;
  const showMetrics = metricsAllowed && view.metrics && Boolean(results);
  const showEvents = view.events && Boolean(results);

  const changeView = (patch: Partial<typeof view>) => {
    const next = {...view, ...patch};
    setView(next);
    saveView(next);
  };

  // Metrics follow the searched range, category, and instance.
  useEffect(() => {
    if (!showMetrics || !results) return;
    postToHost({type: 'metrics', category: view.category, from: fromMs, to: toMs});
  }, [showMetrics, view.category, fromMs, toMs, target, metricsNonce]);

  useEffect(() => {
    if (!showEvents || !results) return;
    postToHost({type: 'events', from: fromMs, to: toMs, systemJobs: Boolean(view.systemJobs)});
  }, [showEvents, fromMs, toMs, target, metricsNonce, view.systemJobs]);

  // A category that isn't enabled leaves the others, and the entry figures, working.
  const metricsOff = metricsStatus.state === 'unavailable' && metricsStatus.reason !== 'category';

  // Metrics around the selected entry, once the selection settles.
  useEffect(() => {
    setAround(undefined);
    if (!metricsAllowed || !view.metrics || !selected || metricsOff) return;
    const timer = setTimeout(
      () =>
        postToHost({
          type: 'entryMetrics',
          key: selected.key,
          thread: selected.thread,
          timestampMs: selected.timestampMs,
        }),
      300,
    );
    return () => clearTimeout(timer);
  }, [metricsAllowed, view.metrics, selected?.key, target, metricsOff, metricsNonce]);

  // The job run behind a job thread's entry, from the runs marked on the charts.
  const eventsCurrent = showEvents && events && events.from === fromMs && events.to === toMs ? events : undefined;
  const entryJob =
    selected && eventsCurrent ? entryJobRun(eventsCurrent.events, selected.thread, selected.timestampMs) : undefined;
  const entryAround: EntryMetricsContext | undefined =
    selected && around?.key === selected.key
      ? {...around, job: entryJob}
      : selected && entryJob
        ? {
            key: selected.key,
            at: selected.timestampMs,
            from: selected.timestampMs,
            to: selected.timestampMs,
            dimension: `Job ${entryJob.label}`,
            figures: [],
            job: entryJob,
          }
        : undefined;

  /** Searches with the current time range kept, unless the query brings its own. */
  const showLogs = (query: LogSearchQuery) =>
    applySearch({
      from: results?.from,
      to: results?.to,
      ...query,
      ...(query.from && query.to ? {} : {from: results?.from, to: results?.to}),
    });

  const eventMarkers: React.ReactNode = eventsCurrent ? (
    <EventMarkers
      events={eventsCurrent.events}
      from={fromMs}
      to={toMs}
      onSelect={(event: ExplorerEvent) => applySearch(event.query)}
    />
  ) : null;

  return (
    <div className="lx-app">
      <header className="lx-top">
        <div className="lx-top__row">
          <SearchBox
            ref={searchRef}
            value={form.search ?? ''}
            lcql={Boolean(form.lcql)}
            suggestions={suggestions}
            values={lcqlValues}
            onChange={(value) => update({search: value})}
            onLcqlChange={(lcql) => update({lcql})}
            onSubmit={() => search()}
          />
          <TimeRangePicker
            value={time}
            onChange={(range) => update({from: range.from, to: range.to, window: range.window ?? form.window}, true)}
          />
          <button
            type="button"
            className="btn btn-run lx-run"
            onClick={() => search()}
            disabled={status.kind === 'loading'}
          >
            {status.kind === 'loading' ? <Spinner size="md" /> : <span className="ic ic-search" aria-hidden />}
            Search
          </button>
          <SavedSearchMenu
            saved={saved}
            recent={recent}
            onApply={applySearch}
            onSave={() => postToHost({type: 'saveSearch', form: formRef.current})}
            onDelete={(id) => postToHost({type: 'deleteSearch', id})}
          />
        </div>
        <FilterBar
          levels={form.levels ?? []}
          filters={form.filters ?? []}
          values={values}
          onLevelsChange={(levels) => update({levels}, true)}
          onFiltersChange={(filters: ExplorerFilter[]) => update({filters}, true)}
        />
        {results && chart && rows.length > 0 ? (
          <Histogram
            rows={rows}
            from={fromMs}
            to={toMs}
            truncated={results.hasMore}
            overlay={eventMarkers}
            position={topRow && topRow.key !== rows[0]?.key ? topRow.timestampMs : undefined}
            onSelectRange={(from, to) =>
              update({from: new Date(from).toISOString(), to: new Date(Math.min(to, Date.now())).toISOString()}, true)
            }
          />
        ) : null}
        {showMetrics ? (
          <MetricsStrip
            category={view.category}
            from={fromMs}
            to={toMs}
            metrics={metrics}
            status={metricsStatus}
            loading={metricsLoading}
            overlay={eventMarkers}
            onCategoryChange={(category) => changeView({category})}
            onRetry={() => {
              postToHost({type: 'retryMetrics'});
              setMetricsStatus({state: 'available'});
              setMetricsNonce((n) => n + 1);
            }}
            onSelectRange={(start, end) =>
              update({from: new Date(start).toISOString(), to: new Date(Math.min(end, Date.now())).toISOString()}, true)
            }
            onSelectTime={(time) => {
              const range = zoomAround(time, fromMs, toMs, Date.now());
              update({from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString()}, true);
            }}
            selected={view.lanes?.[view.category]}
            onSelectedChange={(ids) => changeView({lanes: {...view.lanes, [view.category]: ids}})}
            onShowLogs={showLogs}
          />
        ) : null}
        {eventsCurrent && eventsCurrent.notes.length > 0 ? (
          <div className="lx-metrics__notice muted">{eventsCurrent.notes.join(' ')}</div>
        ) : null}
        <div className="lx-status">
          <StatusLine status={status} results={results} onClearStackTrace={() => search()} />
          <span className="lx-spacer" />
          {eventsCurrent && eventsCurrent.events.length > 0 ? <EventLegend /> : null}
          {instances.length > 1 ? (
            <label
              className="lx-option lx-instance"
              title="Instance to search. Changing it does not change the workspace's active instance."
            >
              Instance
              <select
                className="select"
                value={instanceKey}
                onChange={(e) => {
                  postToHost({type: 'selectInstance', key: e.currentTarget.value});
                }}
              >
                {instances.map((option) => (
                  <option key={option.key} value={option.key} title={option.description}>
                    {option.key === '' && instance && instanceKey === ''
                      ? `${option.label}: ${instance}`
                      : option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : instance ? (
            <span className="lx-instance" title="Instance">
              {instance}
            </span>
          ) : null}
          <label className="lx-option" title="Entries to load per page">
            Show
            <select
              className="select"
              value={form.count ?? 200}
              onChange={(e) => update({count: Number(e.currentTarget.value)}, true)}
            >
              {COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`lx-toggle${wrap ? ' is-on' : ''}`}
            aria-pressed={wrap}
            onClick={() => setWrap((v) => !v)}
            title="Show more of each message"
          >
            Wrap
          </button>
          <button
            type="button"
            className={`lx-toggle${chart ? ' is-on' : ''}`}
            aria-pressed={chart}
            onClick={() => setChart((v) => !v)}
            title="Show the chart"
          >
            Chart
          </button>
          {metricsAllowed ? (
            <button
              type="button"
              className={`lx-toggle${view.metrics ? ' is-on' : ''}`}
              aria-pressed={view.metrics}
              onClick={() => changeView({metrics: !view.metrics})}
              title="Chart Metrics API figures on the same time axis"
            >
              Metrics
            </button>
          ) : null}
          <button
            type="button"
            className={`lx-toggle${view.events ? ' is-on' : ''}`}
            aria-pressed={view.events}
            onClick={() => changeView({events: !view.events})}
            title="Mark job runs on the charts"
          >
            Jobs
          </button>
          {view.events ? (
            <button
              type="button"
              className={`lx-toggle${view.systemJobs ? ' is-on' : ''}`}
              aria-pressed={Boolean(view.systemJobs)}
              onClick={() => changeView({systemJobs: !view.systemJobs})}
              title="Also mark finished platform jobs. They are left out by default, except imports, exports, and search indexing."
            >
              System jobs
            </button>
          ) : null}
        </div>
      </header>
      <main className={`lx-main${selected ? ' has-detail' : ''}`}>
        {rows.length > 0 ? (
          <LogList
            rows={rows}
            now={now}
            wrap={wrap}
            selectedKey={selectedKey}
            onSelect={(row) => setSelectedKey(row.key)}
            onOpen={(row) => postToHost({type: 'openEntry', row})}
            footer={results?.hasMore ? <LoadMore status={more} onLoad={loadMore} /> : undefined}
            onEndReached={results?.hasMore && more.kind === 'idle' ? loadMore : undefined}
            onTopRowChange={setTopRow}
          />
        ) : (
          <div className="lx-empty">
            {status.kind === 'loading' ? (
              <Spinner size="lg" />
            ) : results ? (
              <>
                <div className="lx-empty__title">No entries</div>
                <div className="hint">Try a wider time range, fewer filters, or other severities.</div>
              </>
            ) : null}
          </div>
        )}
        {selected ? (
          <EntryDetail
            row={selected}
            around={entryAround}
            onShowJob={(query) => applySearch(query)}
            now={now}
            onClose={() => setSelectedKey(undefined)}
            onOpen={(row) => postToHost({type: 'openEntry', row})}
            onCopy={(text) => postToHost({type: 'copy', text})}
            onOpenSource={(ref) =>
              postToHost({type: 'openSource', remotePath: ref.remotePath, line: ref.line, column: ref.column})
            }
            onPeekFrames={(row) => postToHost({type: 'peekFrames', row})}
            onFilter={addFilter}
            onStackTrace={(stackTraceId) => postToHost({type: 'stackTrace', stackTraceId, form: formRef.current})}
          />
        ) : null}
      </main>
    </div>
  );
}

function LoadMore({onLoad, status}: {onLoad: () => void; status: MoreStatus}) {
  if (status.kind === 'loading')
    return (
      <div className="lx-more">
        <Spinner size="sm" /> Loading older entries…
      </div>
    );
  return (
    <div className="lx-more">
      {status.kind === 'error' ? (
        <span className="lx-status__error" role="alert">
          {status.message}
        </span>
      ) : null}
      <button type="button" className="btn lx-more__button" onClick={onLoad}>
        {status.kind === 'error' ? 'Retry' : 'Load older entries'}
      </button>
    </div>
  );
}

function StatusLine({
  onClearStackTrace,
  results,
  status,
}: {
  onClearStackTrace: () => void;
  results?: ExplorerResults;
  status: Status;
}) {
  if (status.kind === 'error')
    return (
      <span className="lx-status__error" role="alert">
        {status.message}
      </span>
    );
  if (status.kind === 'loading') return <span className="muted">Searching…</span>;
  if (!results) return null;
  const total = `${results.totalIsApproximate ? 'about ' : ''}${results.total.toLocaleString()}`;
  return (
    <span className="lx-status__text">
      {results.stackTraceId ? (
        <span className="lx-chip lx-chip--info">
          <span className="lx-chip__field">Stack trace</span>
          <span className="lx-chip__value">{results.stackTraceId}</span>
          <button type="button" className="lx-chip__remove" onClick={onClearStackTrace} aria-label="Back to the search">
            <span className="ic ic-close" aria-hidden />
          </button>
        </span>
      ) : null}
      {results.rows.length === 0 ? (
        'No entries'
      ) : (
        <>
          <strong>{results.rows.length.toLocaleString()}</strong> of <strong>{total}</strong> entries, newest first
        </>
      )}
      {results.hasMore && results.rows.length > 0 ? (
        <span className="muted">
          {' '}
          · loaded back to {formatLoadedEdge(results.rows.at(-1)!.timestampMs, Date.parse(results.to))} UTC, scroll for
          older
        </span>
      ) : null}
      {results.cappedWindows > 0 ? (
        <span className="muted"> · some periods matched over 10,000 entries in one second and were skipped</span>
      ) : null}
    </span>
  );
}
