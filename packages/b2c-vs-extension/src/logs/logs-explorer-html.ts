/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// HTML shell for the Logs Explorer. The UI is a React app bundled to
// dist/webview-ui/logs-explorer.js (src/webview-ui/logs-explorer/).

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export interface LogsExplorerHtmlOptions {
  cspSource: string;
  /** Gates the script; scripts without it are blocked. */
  nonce: string;
  scriptUri: string;
  styleUris: string[];
}

/** The Logs Explorer page. */
export function renderLogsExplorerHtml({cspSource, nonce, scriptUri, styleUris}: LogsExplorerHtmlOptions): string {
  const styles = styleUris.map((uri) => `<link rel="stylesheet" href="${escapeAttr(uri)}">`).join('\n');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; img-src ${cspSource} data:; font-src ${cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Logs Explorer</title>
${styles}
</head><body class="logs-explorer">
<div id="root"></div>
<script type="module" nonce="${nonce}" src="${escapeAttr(scriptUri)}"></script>
</body></html>`;
}
