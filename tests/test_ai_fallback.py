from app import ai


def test_fallback_uses_first_line_as_title():
    t = ai.fallback_ticket("Lipsesc bratari la intrare\nla poarta 3, vreo 200")
    assert t["title"] == "Lipsesc bratari la intrare"
    assert "poarta 3" in t["description"]


def test_fallback_truncates_long_title():
    assert len(ai.fallback_ticket("x" * 300)["title"]) == 80
