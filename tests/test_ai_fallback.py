from app import ai


def test_fallback_uses_first_line_as_title():
    t = ai.fallback_ticket("Lipsesc bratari la intrare\nla poarta 3, vreo 200")
    assert t["title"] == "Lipsesc bratari la intrare"
    assert "poarta 3" in t["description"]


def test_fallback_truncates_long_title():
    assert len(ai.fallback_ticket("x" * 300)["title"]) == 80


# ---------- OpenRouter (no network: urlopen is faked) ----------

import io
import json
import urllib.error

import pytest


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        pass


@pytest.fixture
def openrouter(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test")
    sent = {}

    def answer(content=None, error=None):
        def fake_urlopen(req, timeout):
            sent["url"], sent["headers"], sent["body"] = req.full_url, dict(req.header_items()), json.loads(req.data)
            if error:
                raise error
            return FakeResponse(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
        monkeypatch.setattr(ai.urllib.request, "urlopen", fake_urlopen)
        return sent

    return answer


def test_openrouter_builds_the_ticket(openrouter):
    sent = openrouter(json.dumps({"title": "Wifi picat la backstage", "description": "De azi dimineata.",
                                  "priority": "urgent", "category": "Tehnic"}))
    t = ai.extract_ticket("nu merge wifi la backstage", "Mihai", [{"from": "Ana", "text": "salut"}])
    assert t == {"title": "Wifi picat la backstage", "description": "De azi dimineata.",
                 "priority": "urgent", "category": "tehnic"}
    assert sent["url"] == "https://openrouter.ai/api/v1/chat/completions"
    assert sent["headers"]["Authorization"] == "Bearer sk-or-test"
    assert sent["body"]["model"] == ai.OPENROUTER_MODEL
    assert "Ana: salut" in sent["body"]["messages"][1]["content"]


def test_openrouter_json_in_code_fence_and_bad_priority(openrouter):
    openrouter('```json\n{"title": "T", "description": "D", "priority": "foarte mare", "category": "x"}\n```')
    t = ai.extract_ticket("text", "Mihai", [])
    assert t["title"] == "T" and t["priority"] == "medium"


def test_openrouter_garbage_falls_back(openrouter):
    openrouter("nu stiu")
    assert ai.extract_ticket("Lipsesc bratari\nla poarta 3", "M", [])["title"] == "Lipsesc bratari"


def test_openrouter_http_error_falls_back(openrouter):
    openrouter(error=urllib.error.HTTPError("u", 402, "Payment Required", {}, io.BytesIO(b"no credits")))
    assert ai.extract_ticket("Lipsesc bratari", "M", [])["title"] == "Lipsesc bratari"


def test_openrouter_retries_without_schema_on_400(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-or-test")
    calls = []

    def fake_urlopen(req, timeout):
        body = json.loads(req.data)
        calls.append("response_format" in body)
        if "response_format" in body:
            raise urllib.error.HTTPError("u", 400, "Bad Request", {}, io.BytesIO(b"schema not supported"))
        return FakeResponse(json.dumps({"choices": [{"message": {"content":
            '{"title": "T", "description": "D", "priority": "high", "category": "c"}'}}]}).encode())

    monkeypatch.setattr(ai.urllib.request, "urlopen", fake_urlopen)
    assert ai.extract_ticket("x", "M", [])["priority"] == "high"
    assert calls == [True, False]


def test_openrouter_no_retry_on_other_errors(openrouter):
    calls = []
    sent = openrouter(error=urllib.error.HTTPError("u", 402, "Payment Required", {}, io.BytesIO(b"")))
    orig = ai.urllib.request.urlopen
    ai.urllib.request.urlopen = lambda req, timeout: (calls.append(1), orig(req, timeout))[1]
    ai.extract_ticket("x", "M", [])
    assert calls == [1]
