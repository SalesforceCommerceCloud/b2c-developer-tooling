# Copyright (c) 2025, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
"""Persistent auth-session store, shared with the B2C CLI / TypeScript SDK.

This reads and writes the **same** ``auth-sessions.json`` file as
``src/auth/session-store.ts``, in the same oclif *data* directory for the
``@salesforce/b2c-cli`` application. A token minted by ``b2c auth login`` is
therefore usable from Python and vice-versa.

- ``auth login`` / PKCE — stores access + refresh tokens.
- Implicit (legacy) — stores access token only.
- ``auth client`` — stores access token only; the client secret is NEVER
  persisted and client-credentials sessions do not auto-renew.

Sessions are keyed by ``client_id``, one record per client. Backends are
pluggable via :class:`AuthSessionBackend`; the default is
:class:`FileAuthSessionBackend`.
"""

from __future__ import annotations

import contextlib
import json
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, Protocol

from b2c_tooling_sdk.auth.jwt_utils import DEFAULT_EXPIRY_BUFFER_SEC, decode_jwt_token_info
from b2c_tooling_sdk.defaults import DEFAULT_ACCOUNT_MANAGER_HOST
from b2c_tooling_sdk.logging import get_logger

_SESSION_FILE = "auth-sessions.json"
#: Pre-PKCE stateful store; may contain base64-encoded client renewal credentials.
_LEGACY_SESSION_FILE = "auth-session.json"

#: oclif ``dirname`` for the b2c CLI (see ``packages/b2c-cli/package.json`` ``oclif.dirname``).
_OCLIF_DIRNAME = "b2c"

#: The auth flow that produced a stored session.
AuthSessionFlow = Literal["pkce", "implicit", "client-credentials"]

# Maps snake_case dataclass fields to the camelCase JSON keys the TS SDK uses.
_FIELD_TO_JSON = {
    "client_id": "clientId",
    "flow": "flow",
    "pkce_unsupported": "pkceUnsupported",
    "access_token": "accessToken",
    "refresh_token": "refreshToken",
    "sub": "sub",
    "expires_at": "expiresAt",
    "scopes": "scopes",
    "account_manager_host": "accountManagerHost",
    "last_used_at": "lastUsedAt",
}
_JSON_TO_FIELD = {v: k for k, v in _FIELD_TO_JSON.items()}


@dataclass
class AuthSession:
    """One persisted authentication session, keyed by :attr:`client_id`.

    Field names are snake_case in Python but serialize to the camelCase keys the
    TypeScript SDK writes (``clientId``, ``accessToken``, ``refreshToken``, ...).
    """

    client_id: str
    flow: AuthSessionFlow
    access_token: str
    pkce_unsupported: bool | None = None
    refresh_token: str | None = None
    sub: str | None = None
    expires_at: str | None = None
    scopes: list[str] | None = None
    account_manager_host: str | None = None
    last_used_at: str | None = None

    def to_json(self) -> dict[str, Any]:
        """Serialize to a dict with camelCase keys, omitting ``None`` fields (matching JSON.stringify)."""
        out: dict[str, Any] = {}
        for py_field, json_key in _FIELD_TO_JSON.items():
            value = getattr(self, py_field)
            if value is not None:
                out[json_key] = value
        return out

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> AuthSession:
        """Build an :class:`AuthSession` from a camelCase dict written by any backend."""
        kwargs: dict[str, Any] = {}
        for json_key, value in data.items():
            field_name = _JSON_TO_FIELD.get(json_key)
            if field_name is not None:
                kwargs[field_name] = value
        return cls(**kwargs)


class AuthSessionBackend(Protocol):
    """Pluggable backend for the auth-session store."""

    def find(self, client_id: str) -> AuthSession | None: ...

    def save(self, session: AuthSession) -> None: ...

    def delete(self, client_id: str) -> None: ...

    def list(self) -> list[AuthSession]: ...

    def clear_all(self) -> None: ...


def _now_iso() -> str:
    return datetime.now(tz=UTC).isoformat().replace("+00:00", "Z")


def get_default_data_dir(
    *,
    data_directory: str | None = None,
    environment: dict[str, str] | None = None,
    home_directory: str | None = None,
    platform: str | None = None,
) -> Path:
    """Resolve the shared oclif-compatible B2C *data* directory (the session store).

    Mirrors ``@oclif/core``'s ``Config.dataDir`` — and the sibling
    :func:`~b2c_tooling_sdk.config.settings.get_b2c_config_directory` — so the SDK
    reads the same ``auth-sessions.json`` the ``b2c`` CLI writes:

    ``$B2C_DATA_DIR | $XDG_DATA_HOME | (win32 %LOCALAPPDATA%) | ~/.local/share`` then ``/b2c``.

    Note: oclif's *data* dir uses the XDG ``~/.local/share`` base on macOS too —
    *not* ``~/Library/Application Support`` (that path is only oclif's *cache* dir).
    """
    if data_directory:
        return Path(data_directory).resolve()

    env = environment if environment is not None else dict(os.environ)
    home = home_directory or str(Path.home())
    plat = platform or sys.platform

    base_directory = (
        env.get("B2C_DATA_DIR")
        or env.get("XDG_DATA_HOME")
        or (env.get("LOCALAPPDATA") if plat == "win32" else None)
        or os.path.join(home, ".local", "share")
    )
    return Path(base_directory) / _OCLIF_DIRNAME


@dataclass
class FileAuthSessionBackend:
    """Default JSON-file backend at ``<data dir>/auth-sessions.json``.

    Writes atomically via a temp file + rename, with the directory created
    ``0o700`` and the file written ``0o600`` (matching the TS backend, since the
    file holds long-lived PKCE refresh tokens).
    """

    data_dir: Path

    def __post_init__(self) -> None:
        self.data_dir = Path(self.data_dir)

    def _file_path(self) -> Path:
        return self.data_dir / _SESSION_FILE

    def _read(self) -> list[AuthSession]:
        path = self._file_path()
        if not path.exists():
            return []
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as error:  # noqa: BLE001 - corrupt file is non-fatal
            get_logger("auth.session_store").debug("Failed to read store %s: %s", path, error)
            return []
        sessions = data.get("sessions") if isinstance(data, dict) else None
        if not isinstance(sessions, list):
            return []
        return [AuthSession.from_json(s) for s in sessions if isinstance(s, dict)]

    def _write(self, sessions: list[AuthSession]) -> None:
        if not self.data_dir.exists():
            self.data_dir.mkdir(parents=True, exist_ok=True)
            # Best-effort: chmod is a no-op / may fail on non-POSIX filesystems.
            with contextlib.suppress(OSError):
                os.chmod(self.data_dir, 0o700)
        store = {"version": 1, "sessions": [s.to_json() for s in sessions]}
        tmp_path = self.data_dir / f"{_SESSION_FILE}.{os.getpid()}.{time.time_ns()}.tmp"
        # JSON.stringify(store, null, 2) — 2-space indent, no trailing newline.
        # Open with mode 0o600 up front (matching the TS backend's writeFileSync
        # mode option) so the file is never briefly world/group-readable between
        # creation and a later chmod - the umask does not affect an explicit
        # os.open mode argument.
        fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(json.dumps(store, indent=2))
        except BaseException:
            with contextlib.suppress(OSError):
                os.remove(tmp_path)
            raise
        os.replace(tmp_path, self._file_path())

    def find(self, client_id: str) -> AuthSession | None:
        return next((s for s in self._read() if s.client_id == client_id), None)

    def save(self, session: AuthSession) -> None:
        sessions = self._read()
        session.last_used_at = _now_iso()
        for i, existing in enumerate(sessions):
            if existing.client_id == session.client_id:
                sessions[i] = session
                break
        else:
            sessions.append(session)
        self._write(sessions)

    def delete(self, client_id: str) -> None:
        sessions = self._read()
        remaining = [s for s in sessions if s.client_id != client_id]
        if len(remaining) != len(sessions):
            self._write(remaining)

    def list(self) -> list[AuthSession]:
        return self._read()

    def clear_all(self) -> None:
        # Remove both the current multi-session store and the pre-PKCE single-session
        # file (which may contain client renewal credentials).
        failures: list[str] = []
        for path in (self._file_path(), self.data_dir / _LEGACY_SESSION_FILE):
            if not path.exists():
                continue
            try:
                path.unlink()
            except OSError as error:
                get_logger("auth.session_store").error("Failed to remove session file %s: %s", path, error)
                failures.append(str(path))
        if failures:
            raise RuntimeError(f"Failed to remove stored authentication data: {', '.join(failures)}")


@dataclass
class InMemoryAuthSessionBackend:
    """In-memory backend, useful for tests and IDE adapters."""

    _sessions: dict[str, AuthSession] = field(default_factory=dict)

    def find(self, client_id: str) -> AuthSession | None:
        return self._sessions.get(client_id)

    def save(self, session: AuthSession) -> None:
        session.last_used_at = _now_iso()
        self._sessions[session.client_id] = session

    def delete(self, client_id: str) -> None:
        self._sessions.pop(client_id, None)

    def list(self) -> list[AuthSession]:
        return list(self._sessions.values())

    def clear_all(self) -> None:
        self._sessions.clear()


_active_backend: AuthSessionBackend | None = None


def _get_backend() -> AuthSessionBackend:
    global _active_backend
    if _active_backend is None:
        _active_backend = FileAuthSessionBackend(get_default_data_dir())
    return _active_backend


def set_auth_session_backend(backend: AuthSessionBackend | None) -> None:
    """Register an auth-session backend. Pass ``None`` to fall back to the file backend."""
    global _active_backend
    _active_backend = backend


def get_auth_session_backend() -> AuthSessionBackend:
    """Return the active backend (lazily creating the file-backed default)."""
    return _get_backend()


def initialize_file_auth_session_store(data_dir: str | os.PathLike[str]) -> None:
    """Install a :class:`FileAuthSessionBackend` pointed at ``data_dir``."""
    set_auth_session_backend(FileAuthSessionBackend(Path(data_dir)))


def auth_session_matches_host(session: AuthSession, account_manager_host: str) -> bool:
    """Whether ``session`` was issued by ``account_manager_host`` (case-insensitive).

    Legacy sessions without a recorded host are treated as the default Account
    Manager host.
    """
    stored = session.account_manager_host or DEFAULT_ACCOUNT_MANAGER_HOST
    return stored.lower() == account_manager_host.lower()


def find_auth_session(client_id: str, account_manager_host: str | None = None) -> AuthSession | None:
    """Read the stored session for ``client_id`` (or ``None``).

    When ``account_manager_host`` is given, a session stored for a different
    Account Manager host is not returned, so a stored token is never sent to (or
    refreshed against) a host other than the one that issued it.
    """
    session = _get_backend().find(client_id)
    if session is not None and account_manager_host and not auth_session_matches_host(session, account_manager_host):
        get_logger("auth.session_store").debug(
            "Skipping stored session for client %s: issued for another Account Manager host", client_id
        )
        return None
    return session


def save_auth_session(session: AuthSession) -> None:
    """Write a session, replacing any prior record for the same ``client_id``."""
    _get_backend().save(session)


def delete_auth_session(client_id: str) -> None:
    """Delete the session for ``client_id``."""
    _get_backend().delete(client_id)


def list_auth_sessions() -> list[AuthSession]:
    """List all stored sessions (for diagnostics)."""
    return _get_backend().list()


def clear_all_auth_sessions() -> None:
    """Remove every stored session. Used by ``auth logout``."""
    _get_backend().clear_all()


def is_auth_session_token_valid(
    session: AuthSession,
    required_scopes: list[str] | None = None,
    expiry_buffer_sec: int = DEFAULT_EXPIRY_BUFFER_SEC,
    required_client_id: str | None = None,
) -> bool:
    """Return ``True`` if the session's access token is present, unexpired, and in-scope.

    Performs no network calls — validity is derived from the JWT ``exp``/``scope``.
    """
    logger = get_logger("auth.session_store")
    required_scopes = required_scopes or []
    if required_client_id and session.client_id != required_client_id:
        logger.debug("Token client ID mismatch: %s != %s", session.client_id, required_client_id)
        return False
    try:
        expires, scopes = decode_jwt_token_info(session.access_token)
    except Exception:
        logger.debug("Token invalid (e.g. not a JWT)")
        return False
    exp_sec = int(expires.timestamp())
    if exp_sec == 0:
        logger.debug("Token has no exp claim; treating as invalid")
        return False
    now_sec = int(time.time())
    if now_sec >= exp_sec - expiry_buffer_sec:
        logger.debug("Token missing or expired")
        return False
    if required_scopes and not all(s in scopes for s in required_scopes):
        logger.debug("Token missing required scopes")
        return False
    return True


def reset_auth_session_store_for_testing() -> None:
    """Reset the active backend (tests). The next call falls back to the file default."""
    global _active_backend
    _active_backend = None


__all__ = [
    "AuthSession",
    "AuthSessionFlow",
    "AuthSessionBackend",
    "FileAuthSessionBackend",
    "InMemoryAuthSessionBackend",
    "get_default_data_dir",
    "set_auth_session_backend",
    "get_auth_session_backend",
    "initialize_file_auth_session_store",
    "auth_session_matches_host",
    "find_auth_session",
    "save_auth_session",
    "delete_auth_session",
    "list_auth_sessions",
    "clear_all_auth_sessions",
    "is_auth_session_token_valid",
    "reset_auth_session_store_for_testing",
]
