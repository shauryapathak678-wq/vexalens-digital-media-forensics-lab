from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlparse

import httpx
from PicImageSearch import BaiDu, Bing, Google, Network, Tineye, Yandex
from PicImageSearch.exceptions import ParsingError

ENGINE_TIMEOUT_SECONDS = 30.0
MAX_ENGINE_RESULTS = 50

SUPPORTED_ENGINES = ("google", "yandex", "bing", "tineye", "baidu")
_ENGINE_CLASSES = {
    "google": Google,
    "yandex": Yandex,
    "bing": Bing,
    "tineye": Tineye,
    "baidu": BaiDu,
}

_CAPTCHA_MARKERS = (
    "captcha",
    "unusual traffic",
    "verify you are human",
    "verify that you are not a robot",
    "automated queries",
    "automated traffic",
    "security challenge",
    "access denied",
    "too many requests",
)


@dataclass(frozen=True)
class ProviderResponse:
    payload: dict[str, Any]
    elapsed_ms: int
    attempts: int
    http_statuses: tuple[int, ...] = ()


class ProviderRequestError(Exception):
    def __init__(
        self,
        message: str,
        category: str,
        attempts: int = 1,
        http_statuses: tuple[int, ...] = (),
    ) -> None:
        super().__init__(message)
        self.category = category
        self.attempts = attempts
        self.http_statuses = http_statuses


@dataclass(frozen=True)
class _ResponseObservation:
    status_code: int
    url: str
    body_sample: str


def _new_network(timeout_seconds: float) -> Network:
    return Network(timeout=timeout_seconds)


def _response_items(engine: str, response: Any) -> list[Any]:
    collections = [getattr(response, "raw", None) or []]
    if engine == "bing":
        collections.extend((
            getattr(response, "pages_including", None) or [],
            getattr(response, "visual_search", None) or [],
        ))
    elif engine == "baidu":
        collections.append(getattr(response, "exact_matches", None) or [])

    unique: list[Any] = []
    seen: set[tuple[str, str, str]] = set()
    for collection in collections:
        for item in collection:
            key = (
                str(getattr(item, "url", "") or "")[:4096],
                str(getattr(item, "image_url", "") or "")[:4096],
                str(getattr(item, "title", "") or getattr(item, "name", "") or "")[:500],
            )
            if key not in seen:
                seen.add(key)
                unique.append(item)
            if len(unique) >= MAX_ENGINE_RESULTS:
                return unique
    return unique


def _origin_image_url(item: Any) -> str:
    origin = getattr(item, "origin", None)
    if isinstance(origin, dict):
        for key in (
            "image_url",
            "imageUrl",
            "contentUrl",
            "original_url",
            "image_src",
            "imgUrl",
            "objURL",
        ):
            value = origin.get(key)
            if isinstance(value, str) and value.startswith(("http://", "https://")):
                return value
        for key in ("originalImage", "image"):
            nested = origin.get(key)
            if isinstance(nested, dict):
                for nested_key in ("url", "imageUrl", "image_url", "src"):
                    value = nested.get(nested_key)
                    if isinstance(value, str) and value.startswith(("http://", "https://")):
                        return value

    if origin is not None and callable(origin):
        try:
            for image in origin("img").items():
                for attribute in ("data-iurl", "data-src", "src"):
                    value = image.attr(attribute)
                    if isinstance(value, str) and value.startswith(("http://", "https://")):
                        return value
            for link in origin("a").items():
                href = link.attr("href")
                if not isinstance(href, str) or len(href) > 4096:
                    continue
                for key, value in parse_qsl(urlparse(href).query):
                    if key.lower() in {"imgurl", "mediaurl", "imageurl"} and value.startswith(("http://", "https://")):
                        return value
        except (AttributeError, TypeError, ValueError):
            pass
    return ""


def _normalize_item(item: Any) -> dict[str, str]:
    page_url = str(getattr(item, "url", "") or "")[:4096]
    image_url = (str(getattr(item, "image_url", "") or "") or _origin_image_url(item))[:4096]
    thumbnail = str(getattr(item, "thumbnail", "") or "")
    if thumbnail.startswith("data:image/"):
        thumbnail = thumbnail if len(thumbnail) <= 32_000 else ""
    else:
        thumbnail = thumbnail[:4096]
    title = str(getattr(item, "title", "") or getattr(item, "name", "") or "")[:500]
    return {
        "page_url": page_url,
        "image_url": image_url,
        "thumbnail_url": thumbnail,
        "title": title,
    }


def _blocked_reason(observations: list[_ResponseObservation], message: str = "") -> str | None:
    lowered_message = message.lower()
    if "bcid not found" in lowered_message:
        return "The search engine did not provide its upload token; the request may have been blocked."
    if any(marker in lowered_message for marker in _CAPTCHA_MARKERS):
        return "The search engine returned a CAPTCHA or challenge; no bypass was attempted."
    for observation in observations:
        if observation.status_code in {401, 403, 429, 451}:
            return (
                "The search engine denied or rate-limited the request "
                f"(HTTP {observation.status_code}); no challenge was bypassed."
            )
        parsed_url = urlparse(observation.url)
        if any(marker in parsed_url.path.lower() for marker in ("captcha", "challenge", "/sorry")):
            return "The search engine returned a CAPTCHA or challenge; no bypass was attempted."
        if any(marker in observation.body_sample for marker in _CAPTCHA_MARKERS):
            return "The search engine returned a CAPTCHA or challenge; no bypass was attempted."
    return None


def _http_error(observations: list[_ResponseObservation]) -> str | None:
    statuses = [item.status_code for item in observations if item.status_code >= 400]
    if statuses:
        return f"The search engine returned HTTP {statuses[-1]}."
    return None


def _exception_category(exc: Exception) -> str:
    if isinstance(exc, (asyncio.TimeoutError, httpx.TimeoutException)):
        return "timeout"
    if isinstance(exc, httpx.RequestError):
        return "network_error"
    if isinstance(exc, ParsingError):
        return "parse_error"
    return "provider_error"


async def request_provider(
    engine: str,
    image_path: Path | str,
    timeout_seconds: float = ENGINE_TIMEOUT_SECONDS,
) -> ProviderResponse:
    engine_class = _ENGINE_CLASSES.get(engine)
    if engine_class is None:
        raise ValueError(f"Unsupported image search engine: {engine}")

    observations: list[_ResponseObservation] = []
    network = _new_network(timeout_seconds)
    client = network.start()

    async def observe_response(response: httpx.Response) -> None:
        try:
            body_sample = response.content[:128_000].decode("utf-8", errors="ignore").lower()
        except (AttributeError, httpx.ResponseNotRead):
            body_sample = ""
        observations.append(
            _ResponseObservation(
                status_code=response.status_code,
                url=str(response.url),
                body_sample=body_sample,
            )
        )

    client.event_hooks.setdefault("response", []).append(observe_response)
    started_at = time.monotonic()
    try:
        provider = engine_class(client=client)
        response = await asyncio.wait_for(
            provider.search(file=str(image_path)),
            timeout=timeout_seconds,
        )
    except Exception as exc:
        statuses = tuple(item.status_code for item in observations)
        blocked_reason = _blocked_reason(observations, str(exc))
        if blocked_reason:
            raise ProviderRequestError(
                blocked_reason,
                "blocked",
                http_statuses=statuses,
            ) from exc
        message = _http_error(observations) or f"{type(exc).__name__}: {exc}"
        raise ProviderRequestError(
            message[:300],
            _exception_category(exc),
            http_statuses=statuses,
        ) from exc
    finally:
        await network.close()

    provider_status = getattr(response, "status_code", None)
    observed_statuses = [item.status_code for item in observations]
    if isinstance(provider_status, int) and provider_status not in observed_statuses:
        observed_statuses.append(provider_status)
    statuses = tuple(observed_statuses)
    blocked_reason = _blocked_reason(observations)
    if provider_status in {401, 403, 429, 451}:
        blocked_reason = (
            "The search engine denied or rate-limited the request "
            f"(HTTP {provider_status}); no challenge was bypassed."
        )
    if blocked_reason:
        raise ProviderRequestError(
            blocked_reason,
            "blocked",
            http_statuses=statuses,
        )
    http_error = _http_error(observations)
    if provider_status and provider_status >= 400:
        http_error = f"The search engine returned HTTP {provider_status}."
    if http_error:
        raise ProviderRequestError(
            http_error,
            "provider_error",
            http_statuses=statuses,
        )

    results = [_normalize_item(item) for item in _response_items(engine, response)]
    return ProviderResponse(
        payload={"results": results},
        elapsed_ms=int((time.monotonic() - started_at) * 1000),
        attempts=1,
        http_statuses=statuses,
    )
