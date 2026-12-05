#!/bin/bash
# Copyright (c) 2025, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2
# For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
#
# macOS: opens a Terminal window that runs run-storefront-test.mjs in the working folder, so the
# command can ask for the storefront login and the SLAS client secret with hidden input when an
# agent starts the run. The output is also written to <folder>/run.log (output only; what is typed
# is not recorded), and the last line of run.log is "== exit <status>" when the command ends.
#
# Usage: open-terminal-run.sh <working folder> [run-storefront-test.mjs options...]
set -euo pipefail
if [ "$(uname)" != Darwin ]; then
  echo "open-terminal-run.sh needs macOS Terminal; run run-storefront-test.mjs in a terminal instead." >&2
  exit 2
fi
dir=$(cd "${1:?working folder}" && pwd)
shift
here=$(cd "$(dirname "$0")" && pwd)
args=$(printf '%q ' "$here/run-storefront-test.mjs" "$@")
cmd="cd $(printf '%q' "$dir") && rm -f run.log && script -q run.log node $args; echo \"== exit \$?\" >> run.log; echo; echo 'Done. You can close this window.'"
osascript - "$cmd" <<'EOF' >/dev/null
on run argv
  tell application "Terminal"
    activate
    do script (item 1 of argv)
  end tell
end run
EOF
echo "Opened a Terminal window; output goes to $dir/run.log"
