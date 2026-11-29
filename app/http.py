"""Shared HTTP plumbing: one async client, response caching, friendly errors."""
from __future__ import annotations

import json
from typing import Any
from urllib.parse import urlencode

import httpx

from .cache import Cache
from .config import settings

cache = Cache(settings.cache_dir / "http_cache.sqlite3", settings.cache_ttl_days * 86400)

_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(45.0, connect=15.0),
            headers={"User-Agent": "market-research-app/1.0 (+local dashboard)"},
            follow_redirects=False,
        )
    return _client


async def close_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


class UpstreamError(Exception):
    """An agency API refused or failed a request. `source` names the agency."""

    def __init__(self, source: str, message: str, status: int = 502):
        super().__init__(message)
        self.source, self.message, self.status = source, message, status


async def get_json(source: str, url: str, params: dict[str, Any] | None = None,
                   secret: dict[str, str] | None = None, method: str = "GET",
                   body: dict[str, Any] | None = None) -> Any:
    """Fetch JSON with caching. `secret` params (API keys) are sent but never cached or logged."""
    params = {k: v for k, v in (params or {}).items() if v is not None}
    cache_key = f"{method} {url}?{urlencode(sorted(params.items()))}"
    if body is not None:
        cache_key += " " + json.dumps(body, sort_keys=True)
    hit = cache.get(cache_key)
    if hit is not None:
        return hit

    send_params = {**params, **{k: v for k, v in (secret or {}).items() if v}}
    try:
        if method == "POST":
            sent_body = {**(body or {}), **{k: v for k, v in (secret or {}).items() if v}}
            resp = await client().post(url, json=sent_body)
        else:
            resp = await client().get(url, params=send_params)
    except httpx.HTTPError as exc:
        raise UpstreamError(source, f"could not reach {source}: {exc.__class__.__name__}") from exc

    if resp.status_code in (301, 302) and "missing_key" in resp.headers.get("location", ""):
        raise UpstreamError(source, "Census API key missing. Add CENSUS_API_KEY to .env.", 401)
    if resp.status_code in (301, 302) and "invalid_key" in resp.headers.get("location", ""):
        raise UpstreamError(source, "Census API key is invalid or not yet activated.", 401)
    if resp.status_code == 204:
        data: Any = []  # Census returns 204 when a query matches no rows.
    elif resp.status_code >= 400:
        text = resp.text.strip().replace("\n", " ")[:300]
        raise UpstreamError(source, f"{source} returned HTTP {resp.status_code}: {text}",
                            404 if resp.status_code == 404 else 502)
    else:
        try:
            data = resp.json()
        except ValueError as exc:
            snippet = resp.text.strip().replace("\n", " ")[:200]
            raise UpstreamError(source, f"{source} sent a non-JSON reply: {snippet}") from exc

    cache.set(cache_key, data)
    return data
