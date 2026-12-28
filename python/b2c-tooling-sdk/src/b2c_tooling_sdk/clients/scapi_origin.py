# Copyright (c) 2025, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
"""Single source of the SCAPI origin for all SCAPI clients.

Mirrors ``src/clients/scapi-origin.ts``. The short code is interpolated into a
hostname that receives bearer tokens, so it is validated before use: a value
such as ``evil.example.com/`` must never be able to redirect credentials.
"""

from __future__ import annotations

import re

_SHORT_CODE_RE = re.compile(r"^[a-z0-9-]+$", re.IGNORECASE)


def is_valid_short_code(short_code: object) -> bool:
    """Return ``True`` if ``short_code`` contains only letters, digits, and hyphens."""
    return isinstance(short_code, str) and _SHORT_CODE_RE.fullmatch(short_code) is not None


def scapi_origin(short_code: str | None) -> str:
    """Return the SCAPI origin (no trailing slash) for ``short_code``.

    :raises ValueError: if ``short_code`` is missing or not a valid short code.
    """
    if not is_valid_short_code(short_code):
        raise ValueError(
            f'Invalid SCAPI short code "{short_code}"; short codes contain only letters, digits, and hyphens.'
        )
    return f"https://{short_code}.api.commercecloud.salesforce.com"


__all__ = ["is_valid_short_code", "scapi_origin"]
