# Copyright (c) 2025, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
"""Tests that stored credentials are bound to the host that issued them.

Covers session-store host filtering, strategies refusing sessions stored for
another Account Manager host, the ~/.mobify MRT key binding, shortCode
validation, and ``scapi_origin``.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import pytest

from b2c_tooling_sdk.auth.oauth_implicit import ImplicitOAuthConfig, ImplicitOAuthStrategy
from b2c_tooling_sdk.auth.oauth_pkce import PkceOAuthConfig, PkceOAuthStrategy
from b2c_tooling_sdk.auth.session_store import (
    AuthSession,
    InMemoryAuthSessionBackend,
    auth_session_matches_host,
    find_auth_session,
    save_auth_session,
    set_auth_session_backend,
)
from b2c_tooling_sdk.auth.stateful_oauth_strategy import StatefulOAuthStrategy, StatefulOAuthStrategyOptions
from b2c_tooling_sdk.clients.scapi_origin import scapi_origin
from b2c_tooling_sdk.config.resolver import ConfigResolver
from b2c_tooling_sdk.config.sources import MobifySource
from b2c_tooling_sdk.config.types import ConfigLoadResult, NormalizedConfig, ResolveConfigOptions
from tests.helpers.jwt import make_jwt

DEFAULT_HOST = "account.demandware.com"
OTHER_HOST = "account-pod5.demandware.net"
CLIENT_ID = "bound-cid"


@pytest.fixture
def store() -> Iterator[InMemoryAuthSessionBackend]:
    backend = InMemoryAuthSessionBackend()
    set_auth_session_backend(backend)
    yield backend
    set_auth_session_backend(None)


def _session(flow: str = "pkce", host: str | None = DEFAULT_HOST) -> AuthSession:
    return AuthSession(
        client_id=CLIENT_ID,
        flow=flow,  # type: ignore[arg-type]
        access_token=make_jwt(expires_in=1800, scope="sfcc.products"),
        refresh_token="stored-refresh" if flow == "pkce" else None,
        sub="user@example.com",
        expires_at="2099-01-01T00:00:00Z",
        scopes=["sfcc.products"],
        account_manager_host=host,
    )


# --- session store ----------------------------------------------------------------


def test_auth_session_matches_host_is_case_insensitive() -> None:
    assert auth_session_matches_host(_session(host="Account.Demandware.COM"), DEFAULT_HOST)
    assert not auth_session_matches_host(_session(host=OTHER_HOST), DEFAULT_HOST)


def test_legacy_session_without_host_counts_as_default_host() -> None:
    legacy = _session(host=None)
    assert auth_session_matches_host(legacy, DEFAULT_HOST)
    assert not auth_session_matches_host(legacy, OTHER_HOST)


def test_find_auth_session_filters_by_host(store: InMemoryAuthSessionBackend) -> None:
    save_auth_session(_session(host=OTHER_HOST))
    assert find_auth_session(CLIENT_ID) is not None  # no host: unchanged behaviour
    assert find_auth_session(CLIENT_ID, OTHER_HOST) is not None
    assert find_auth_session(CLIENT_ID, DEFAULT_HOST) is None


def test_find_auth_session_legacy_no_host_matches_default_only(store: InMemoryAuthSessionBackend) -> None:
    save_auth_session(_session(host=None))
    assert find_auth_session(CLIENT_ID, DEFAULT_HOST) is not None
    assert find_auth_session(CLIENT_ID, OTHER_HOST) is None


# --- strategies ---------------------------------------------------------------------


def test_pkce_does_not_hydrate_session_for_another_host(store: InMemoryAuthSessionBackend) -> None:
    from b2c_tooling_sdk.auth import oauth_pkce

    oauth_pkce._ACCESS_TOKEN_CACHE.clear()
    save_auth_session(_session("pkce", host=DEFAULT_HOST))
    strategy = PkceOAuthStrategy(PkceOAuthConfig(client_id=CLIENT_ID, account_manager_host="evil.example.com"))
    strategy._hydrate()
    assert strategy._refresh_token is None
    assert strategy._cache_key not in oauth_pkce._ACCESS_TOKEN_CACHE


def test_pkce_hydrates_session_for_same_host(store: InMemoryAuthSessionBackend) -> None:
    from b2c_tooling_sdk.auth import oauth_pkce

    oauth_pkce._ACCESS_TOKEN_CACHE.clear()
    save_auth_session(_session("pkce", host=DEFAULT_HOST))
    strategy = PkceOAuthStrategy(PkceOAuthConfig(client_id=CLIENT_ID, account_manager_host=DEFAULT_HOST))
    strategy._hydrate()
    assert strategy._refresh_token == "stored-refresh"
    assert strategy._cache_key in oauth_pkce._ACCESS_TOKEN_CACHE
    oauth_pkce._ACCESS_TOKEN_CACHE.clear()


def test_pkce_cached_token_is_not_shared_between_hosts(store: InMemoryAuthSessionBackend) -> None:
    from b2c_tooling_sdk.auth import oauth_pkce

    oauth_pkce._ACCESS_TOKEN_CACHE.clear()
    save_auth_session(_session("pkce", host=DEFAULT_HOST))
    issuing = PkceOAuthStrategy(PkceOAuthConfig(client_id=CLIENT_ID, account_manager_host=DEFAULT_HOST))
    issuing._hydrate()
    other = PkceOAuthStrategy(PkceOAuthConfig(client_id=CLIENT_ID, account_manager_host="evil.example.com"))
    assert other._cache_key != issuing._cache_key
    assert other._cache_key not in oauth_pkce._ACCESS_TOKEN_CACHE
    oauth_pkce._ACCESS_TOKEN_CACHE.clear()


def test_implicit_does_not_hydrate_session_for_another_host(store: InMemoryAuthSessionBackend) -> None:
    from b2c_tooling_sdk.auth import oauth_implicit

    oauth_implicit._ACCESS_TOKEN_CACHE.clear()
    save_auth_session(_session("implicit", host=DEFAULT_HOST))
    strategy = ImplicitOAuthStrategy(ImplicitOAuthConfig(client_id=CLIENT_ID, account_manager_host="evil.example.com"))
    strategy._hydrate()
    assert strategy._sub == ""
    assert strategy._cache_key not in oauth_implicit._ACCESS_TOKEN_CACHE


async def test_stateful_strategy_does_not_reuse_session_for_another_host(store: InMemoryAuthSessionBackend) -> None:
    record = _session("client-credentials", host=DEFAULT_HOST)
    save_auth_session(record)
    strategy = StatefulOAuthStrategy(record, StatefulOAuthStrategyOptions("evil.example.com"))
    with pytest.raises(RuntimeError):
        await strategy.get_authorization_header()


async def test_stateful_strategy_uses_session_for_matching_host(store: InMemoryAuthSessionBackend) -> None:
    record = _session("client-credentials", host=DEFAULT_HOST)
    save_auth_session(record)
    strategy = StatefulOAuthStrategy(record, StatefulOAuthStrategyOptions(DEFAULT_HOST.upper()))
    assert (await strategy.get_authorization_header()).startswith("Bearer ")


# --- resolver: MRT key binding & shortCode ------------------------------------------------


class _Source:
    name = "TestSource"
    priority = 10

    def __init__(self, config: NormalizedConfig) -> None:
        self._config = config

    def load(self, _options: ResolveConfigOptions) -> ConfigLoadResult | None:
        return ConfigLoadResult(config=self._config, location="test")


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    (tmp_path / ".mobify").write_text(json.dumps({"api_key": "default-key"}), encoding="utf-8")
    return tmp_path


async def test_mobify_key_dropped_when_resolved_origin_differs(home: Path) -> None:
    resolver = ConfigResolver([MobifySource(), _Source(NormalizedConfig(mrt_origin="https://evil.example.com"))])
    result = await resolver.resolve()
    assert result.config.mrt_api_key is None
    assert result.config.mrt_origin == "https://evil.example.com"
    warning = next(w for w in result.warnings if w.code == "CREDENTIAL_HOST_MISMATCH")
    assert warning.details is not None
    assert warning.details["bound_host"] == "cloud.mobify.com"
    assert warning.details["resolved_host"] == "evil.example.com"
    mobify_info = next(s for s in result.sources if s.name == "MobifySource")
    assert "mrt_api_key" in (mobify_info.fields_ignored or [])


async def test_mobify_key_kept_when_origin_matches(home: Path) -> None:
    resolver = ConfigResolver([MobifySource(), _Source(NormalizedConfig(mrt_origin="CLOUD.mobify.com"))])
    result = await resolver.resolve()
    assert result.config.mrt_api_key == "default-key"
    assert not any(w.code == "CREDENTIAL_HOST_MISMATCH" for w in result.warnings)


async def test_mobify_key_kept_with_default_origin(home: Path) -> None:
    result = await ConfigResolver([MobifySource()]).resolve()
    assert result.config.mrt_api_key == "default-key"


async def test_mobify_key_override_is_not_dropped(home: Path) -> None:
    resolver = ConfigResolver([MobifySource(), _Source(NormalizedConfig(mrt_origin="https://other.example.com"))])
    result = await resolver.resolve(NormalizedConfig(mrt_api_key="explicit"))
    assert result.config.mrt_api_key == "explicit"


async def test_mobify_key_from_explicit_credentials_file_is_not_bound(home: Path) -> None:
    creds = home / "creds.json"
    creds.write_text(json.dumps({"api_key": "file-key"}), encoding="utf-8")
    resolver = ConfigResolver([MobifySource(), _Source(NormalizedConfig(mrt_origin="https://other.example.com"))])
    result = await resolver.resolve(options=ResolveConfigOptions(credentials_file=str(creds)))
    assert result.config.mrt_api_key == "file-key"


async def test_invalid_short_code_is_dropped_with_warning(home: Path) -> None:
    resolver = ConfigResolver([_Source(NormalizedConfig(short_code="evil.example.com/"))])
    result = await resolver.resolve()
    assert result.config.short_code is None
    assert any(w.code == "INVALID_VALUE" for w in result.warnings)


async def test_valid_short_code_is_kept(home: Path) -> None:
    result = await ConfigResolver([_Source(NormalizedConfig(short_code="Abc-123"))]).resolve()
    assert result.config.short_code == "Abc-123"
    assert not any(w.code == "INVALID_VALUE" for w in result.warnings)


# --- scapi_origin -------------------------------------------------------------------------


def test_scapi_origin_builds_https_origin() -> None:
    assert scapi_origin("kv7kzm78") == "https://kv7kzm78.api.commercecloud.salesforce.com"


@pytest.mark.parametrize("bad", ["evil.example.com/", "a/b", "", "a b", "x@y", None])
def test_scapi_origin_rejects_invalid_short_codes(bad: str | None) -> None:
    with pytest.raises(ValueError):
        scapi_origin(bad)
