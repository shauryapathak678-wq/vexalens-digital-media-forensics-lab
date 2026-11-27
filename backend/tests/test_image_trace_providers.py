import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest

from backend import image_trace_providers as providers


class FakeClient:
    def __init__(self) -> None:
        self.event_hooks: dict[str, list[Any]] = {"response": []}


class FakeNetwork:
    def __init__(self, timeout: float) -> None:
        self.timeout = timeout
        self.client = FakeClient()
        self.closed = False

    def start(self) -> FakeClient:
        return self.client

    async def close(self) -> None:
        self.closed = True


class FakeEngine:
    response: Any = None
    response_status: int | None = None
    response_body: bytes = b""
    delay: float = 0
    error: Exception | None = None
    seen_files: list[str] = []

    def __init__(self, *, client: FakeClient) -> None:
        self.client = client

    async def search(self, *, file: str) -> Any:
        self.seen_files.append(file)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.response_status is not None:
            response = httpx.Response(
                self.response_status,
                request=httpx.Request("GET", "https://images.example.test/search"),
                content=self.response_body,
            )
            for hook in self.client.event_hooks["response"]:
                await hook(response)
        if self.error:
            raise self.error
        return self.response


def install_fake_provider(
    monkeypatch: pytest.MonkeyPatch,
    engine: str = "google",
) -> FakeNetwork:
    FakeEngine.response = SimpleNamespace(
        raw=[
            SimpleNamespace(
                url="https://example.test/page",
                image_url="https://images.example.test/result.jpg",
                thumbnail="https://images.example.test/thumb.jpg",
                title="Public image",
            )
        ]
    )
    FakeEngine.response_status = None
    FakeEngine.response_body = b""
    FakeEngine.delay = 0
    FakeEngine.error = None
    FakeEngine.seen_files = []
    network = FakeNetwork(timeout=0)
    monkeypatch.setitem(providers._ENGINE_CLASSES, engine, FakeEngine)
    monkeypatch.setattr(providers, "_new_network", lambda timeout: _record_network_timeout(network, timeout))
    return network


def _record_network_timeout(network: FakeNetwork, timeout: float) -> FakeNetwork:
    network.timeout = timeout
    return network


def test_picimagesearch_engines_use_local_files_without_api_keys(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    image_path = tmp_path / "search.jpg"
    image_path.write_bytes(b"jpeg")
    network = install_fake_provider(monkeypatch)
    for key in ("GOOGLE_CLOUD_VISION_API_KEY", "YANDEX_SEARCH_API_KEY", "YANDEX_SEARCH_FOLDER_ID", "TINEYE_API_KEY"):
        monkeypatch.delenv(key, raising=False)

    response = asyncio.run(providers.request_provider("google", image_path))

    assert network.timeout == providers.ENGINE_TIMEOUT_SECONDS
    assert network.closed is True
    assert FakeEngine.seen_files == [str(image_path)]
    assert response.attempts == 1
    assert response.payload == {
        "results": [{
            "page_url": "https://example.test/page",
            "image_url": "https://images.example.test/result.jpg",
            "thumbnail_url": "https://images.example.test/thumb.jpg",
            "title": "Public image",
        }]
    }


def test_bing_collects_page_and_visual_search_results(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    image_path = tmp_path / "search.jpg"
    image_path.write_bytes(b"jpeg")
    install_fake_provider(monkeypatch, "bing")
    FakeEngine.response = SimpleNamespace(
        raw=[],
        pages_including=[SimpleNamespace(url="https://example.test/page", image_url="https://img.example.test/a.jpg", name="Included page")],
        visual_search=[SimpleNamespace(url="https://example.test/visual", image_url="https://img.example.test/b.jpg", name="Visual result")],
    )

    response = asyncio.run(providers.request_provider("bing", image_path))

    assert [item["page_url"] for item in response.payload["results"]] == [
        "https://example.test/page",
        "https://example.test/visual",
    ]
    assert response.payload["results"][1]["title"] == "Visual result"


def test_yandex_original_image_url_is_extracted_from_result_metadata(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    image_path = tmp_path / "search.jpg"
    image_path.write_bytes(b"jpeg")
    install_fake_provider(monkeypatch, "yandex")
    FakeEngine.response = SimpleNamespace(
        raw=[SimpleNamespace(
            url="https://example.test/page",
            image_url="",
            thumbnail="https://img.example.test/thumb.jpg",
            title="Result",
            origin={"originalImage": {"url": "https://img.example.test/original.jpg"}},
        )]
    )

    response = asyncio.run(providers.request_provider("yandex", image_path))

    assert response.payload["results"][0]["image_url"] == "https://img.example.test/original.jpg"


@pytest.mark.parametrize(
    ("status", "body", "reason"),
    [
        (403, b"access denied", "HTTP 403"),
        (200, b"<html>captcha challenge</html>", "CAPTCHA"),
    ],
)
def test_blocked_and_captcha_responses_are_not_no_matches(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    status: int,
    body: bytes,
    reason: str,
) -> None:
    image_path = tmp_path / "search.jpg"
    image_path.write_bytes(b"jpeg")
    network = install_fake_provider(monkeypatch)
    FakeEngine.response = SimpleNamespace(raw=[])
    FakeEngine.response_status = status
    FakeEngine.response_body = body

    with pytest.raises(providers.ProviderRequestError, match=reason) as error:
        asyncio.run(providers.request_provider("google", image_path))

    assert error.value.category == "blocked"
    assert error.value.attempts == 1
    assert network.closed is True


def test_each_engine_request_has_one_ten_second_attempt(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    image_path = tmp_path / "search.jpg"
    image_path.write_bytes(b"jpeg")
    network = install_fake_provider(monkeypatch)
    FakeEngine.delay = 0.1

    with pytest.raises(providers.ProviderRequestError) as error:
        asyncio.run(providers.request_provider("google", image_path, timeout_seconds=0.01))

    assert network.timeout == 0.01
    assert network.closed is True
    assert error.value.category == "timeout"
    assert error.value.attempts == 1


def test_pinned_engine_list_excludes_unsupported_sogou() -> None:
    assert providers.SUPPORTED_ENGINES == ("google", "yandex", "bing", "tineye", "baidu")
    with pytest.raises(ValueError, match="Unsupported"):
        asyncio.run(providers.request_provider("sogou", Path("unused.jpg")))
