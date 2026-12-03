/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Webview markup for the Logs Explorer. All values from the instance are
// rendered with textContent in the script; nothing is interpolated into HTML.

const LEVELS = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];
const WINDOWS: Array<[string, string]> = [
  ['15m', 'Last 15 minutes'],
  ['1h', 'Last hour'],
  ['6h', 'Last 6 hours'],
  ['24h', 'Last 24 hours'],
  ['3d', 'Last 3 days'],
  ['7d', 'Last 7 days'],
  ['15d', 'Last 15 days'],
];

const STYLES = `
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0 16px 16px; }
  header { display: flex; align-items: baseline; gap: 12px; padding: 12px 0 8px; }
  h1 { font-size: 1.3em; margin: 0; font-weight: 600; }
  .muted { color: var(--vscode-descriptionForeground); }
  form { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px 12px; padding: 10px; border: 1px solid var(--vscode-panel-border); border-radius: 4px; }
  label { display: flex; flex-direction: column; gap: 3px; font-size: 0.9em; }
  label.wide { grid-column: 1 / -1; }
  input, select { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); padding: 4px 6px; font-family: inherit; font-size: inherit; }
  input:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); }
  fieldset { border: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; }
  fieldset label { flex-direction: row; align-items: center; gap: 4px; }
  details.more { grid-column: 1 / -1; }
  details.more > div { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px 12px; margin-top: 8px; }
  .actions { grid-column: 1 / -1; display: flex; gap: 8px; align-items: center; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 5px 12px; cursor: pointer; border-radius: 2px; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.link { background: none; color: var(--vscode-textLink-foreground); padding: 0; }
  #status { margin: 10px 0 6px; min-height: 1.4em; }
  #status.error { color: var(--vscode-errorForeground); }
  .layout { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 12px; }
  .layout.no-detail { grid-template-columns: minmax(0, 1fr); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { text-align: left; padding: 3px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  th { font-weight: 600; border-bottom: 1px solid var(--vscode-panel-border); position: sticky; top: 0; background: var(--vscode-editor-background); }
  tbody tr { cursor: pointer; }
  tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  tbody tr.selected { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  col.ts { width: 13em; } col.lvl { width: 5em; } col.cat { width: 14em; }
  .lvl-ERROR, .lvl-FATAL { color: var(--vscode-errorForeground); }
  .lvl-WARN { color: var(--vscode-editorWarning-foreground); }
  .lvl-DEBUG, .lvl-TRACE { color: var(--vscode-descriptionForeground); }
  #detail { border-left: 1px solid var(--vscode-panel-border); padding-left: 12px; overflow: auto; }
  #detail dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 10px; margin: 0 0 8px; }
  #detail dt { color: var(--vscode-descriptionForeground); }
  #detail dd { margin: 0; word-break: break-all; display: flex; gap: 6px; align-items: baseline; }
  #detail pre { white-space: pre-wrap; word-break: break-word; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); background: var(--vscode-textCodeBlock-background); padding: 8px; margin: 0; }
  .detail-actions { display: flex; gap: 8px; margin-bottom: 8px; }
`;

function levelCheckboxes(): string {
  return LEVELS.map(
    (level) =>
      `<label><input type="checkbox" name="levels" value="${level}"${level === 'ERROR' || level === 'FATAL' ? ' checked' : ''}>${level}</label>`,
  ).join('');
}

function windowOptions(): string {
  return WINDOWS.map(
    ([value, label]) => `<option value="${value}"${value === '1h' ? ' selected' : ''}>${label}</option>`,
  ).join('');
}

/** The Logs Explorer page. `nonce` gates the inline script; `cspSource` the webview origin. */
export function renderLogsExplorerHtml(nonce: string, cspSource: string): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>${STYLES}</style>
</head><body>
<header><h1>Logs Explorer</h1><span id="instance" class="muted"></span></header>
<form id="search">
  <label class="wide">Keywords <input name="keywords" placeholder="Words in the message or stack trace; all must match"></label>
  <label>Time range <select name="window">${windowOptions()}</select></label>
  <label>From <input name="from" placeholder="2h, or 2026-12-01T10:00:00Z"></label>
  <label>To <input name="to" placeholder="now"></label>
  <label>Max entries <input name="count" type="number" min="1" max="2000" value="200"></label>
  <label class="wide">Severity <fieldset>${levelCheckboxes()}</fieldset></label>
  <details class="more"><summary>More filters</summary><div>
    <label>Category <input name="category" placeholder="custom.payments, job"></label>
    <label>Exclude category <input name="excludeCategory"></label>
    <label>Request ID <input name="requestId"></label>
    <label>Session ID <input name="sessionId"></label>
    <label>Activity ID <input name="activityId"></label>
    <label>Thread <input name="thread"></label>
    <label>External ID <input name="externalId"></label>
    <label class="wide">LogCenter query (LCQL) <input name="advanced" placeholder='text:"timeout" AND NOT category:custom*'></label>
  </div></details>
  <div class="actions"><button type="submit">Search</button><button type="reset" class="secondary">Reset</button>
    <span class="muted">Separate multiple values with commas. From/To override the time range. Up to 15 days back.</span></div>
</form>
<div id="status" class="muted"></div>
<div id="layout" class="layout no-detail">
  <div><table id="results" hidden><colgroup><col class="ts"><col class="lvl"><col class="cat"><col></colgroup>
    <thead><tr><th>Time (GMT)</th><th>Severity</th><th>Category</th><th>Message</th></tr></thead><tbody></tbody></table></div>
  <aside id="detail" hidden></aside>
</div>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const form = document.getElementById('search');
  const status = document.getElementById('status');
  const table = document.getElementById('results');
  const tbody = table.querySelector('tbody');
  const detail = document.getElementById('detail');
  const layout = document.getElementById('layout');
  let rows = [];
  let selectedKey;

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.assign(node, props || {});
    (children || []).forEach((c) => node.append(c));
    return node;
  }

  function readForm() {
    const data = new FormData(form);
    const value = (k) => (data.get(k) || '').toString();
    return {
      keywords: value('keywords'), window: value('window'), from: value('from'), to: value('to'),
      count: Number(value('count')) || undefined, levels: data.getAll('levels').map(String),
      category: value('category'), excludeCategory: value('excludeCategory'), requestId: value('requestId'),
      sessionId: value('sessionId'), activityId: value('activityId'), externalId: value('externalId'), thread: value('thread'), advanced: value('advanced'),
    };
  }

  function writeForm(values) {
    for (const [key, val] of Object.entries(values)) {
      if (key === 'levels') {
        form.querySelectorAll('input[name=levels]').forEach((cb) => { cb.checked = val.includes(cb.value); });
      } else if (form.elements[key]) {
        form.elements[key].value = val == null ? '' : String(val);
      }
    }
  }

  function setStatus(text, isError) {
    status.textContent = text;
    status.className = isError ? 'error' : 'muted';
  }

  function filterBy(field, value) {
    writeForm({[field]: value});
    if (field !== 'keywords') form.querySelector('details.more').open = true;
    vscode.postMessage({type: 'search', form: readForm()});
  }

  function showDetail(row) {
    selectedKey = row.key;
    tbody.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('selected', tr.dataset.key === row.key));
    detail.replaceChildren();
    const actions = el('div', {className: 'detail-actions'}, [
      el('button', {className: 'secondary', textContent: 'Open in editor', onclick: () => vscode.postMessage({type: 'openEntry', row})}),
    ]);
    if (row.stackTraceId) {
      actions.append(el('button', {className: 'secondary', textContent: 'Same stack trace',
        onclick: () => vscode.postMessage({type: 'stackTrace', stackTraceId: row.stackTraceId, form: readForm()})}));
    }
    const fields = [
      ['Time', row.timestamp], ['Severity', row.level], ['Category', row.category, 'category'],
      ['Thread', row.thread, 'thread'], ['Request ID', row.requestId, 'requestId'],
      ['Session ID', row.sessionId, 'sessionId'], ['Activity ID', row.activityId, 'activityId'],
      ['External ID', row.externalId, 'externalId'], ['Stack trace ID', row.stackTraceId],
    ];
    const dl = el('dl');
    for (const [label, value, filterField] of fields) {
      if (!value) continue;
      const dd = el('dd', {}, [el('span', {textContent: value})]);
      if (filterField) {
        dd.append(el('button', {className: 'link', textContent: 'filter', title: 'Search for entries with this ' + label,
          onclick: () => filterBy(filterField, value)}));
      }
      dl.append(el('dt', {textContent: label}), dd);
    }
    detail.append(actions, dl, el('pre', {textContent: row.message}));
    detail.hidden = false;
    layout.classList.remove('no-detail');
  }

  function render(results) {
    rows = results.rows;
    tbody.replaceChildren(...rows.map((row) => {
      const tr = el('tr', {}, [
        el('td', {textContent: row.timestamp}),
        el('td', {textContent: row.level, className: 'lvl-' + row.level}),
        el('td', {textContent: row.category || '', title: row.category || ''}),
        el('td', {textContent: row.summary, title: row.summary}),
      ]);
      tr.dataset.key = row.key;
      tr.onclick = () => showDetail(row);
      return tr;
    }));
    table.hidden = rows.length === 0;
    const total = (results.totalIsApproximate ? 'about ' : '') + results.total.toLocaleString();
    let text = (results.title ? results.title + ': ' : '') +
      (rows.length === 0 ? 'No entries' : 'Showing ' + rows.length.toLocaleString() + ' of ' + total + ' entries, newest first') +
      ' (' + results.from.replace('T', ' ').slice(0, 19) + ' to ' + results.to.replace('T', ' ').slice(0, 19) + ' GMT).';
    if (results.truncated) text += ' Raise Max entries or narrow the search to see more.';
    if (results.cappedWindows > 0) text += ' Some days matched more than 10,000 entries; narrow the query to see them all.';
    setStatus(text, false);
    const keep = rows.find((r) => r.key === selectedKey);
    if (keep) showDetail(keep);
    else { detail.hidden = true; layout.classList.add('no-detail'); }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    vscode.postMessage({type: 'search', form: readForm()});
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'context') {
      document.getElementById('instance').textContent = msg.instance || 'No instance configured';
    } else if (msg.type === 'loading') {
      setStatus('Searching...', false);
    } else if (msg.type === 'error') {
      setStatus(msg.message, true);
    } else if (msg.type === 'results') {
      render(msg.results);
    }
  });

  vscode.postMessage({type: 'ready'});
})();
</script>
</body></html>`;
}
