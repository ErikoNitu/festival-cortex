import json
from pathlib import Path

from fastapi.testclient import TestClient

from twin.main import create_app

EX = Path(__file__).resolve().parents[2] / "contracts" / "examples"


def test_inventory_search_filter_sort():
    with TestClient(create_app()) as c:
        c.post("/events", json=json.loads((EX / "procurement.recommendation.json").read_text()))
        r = c.get("/inventory", params={"q": "GARDURI"}).json()
        ids = [x["id"] for x in r["rows"]]
        assert next(x for x in r["rows"] if x["id"] == "item:fences")["quantity"] == 300.0
        assert "asset:fence-front-arena" in ids  # Romanian words find the map's English-named assets

        r = c.get("/inventory", params={"q": "gate", "kind": "gate", "sort": "name", "order": "desc"}).json()
        names = [x["name"] for x in r["rows"]]
        assert r["total"] > 0 and names == sorted(names, key=str.lower, reverse=True)
        assert all(x["group"] == "asset" and x["department"] == "d-sec" for x in r["rows"])
        assert r["facets"]["kind"]["gate"] == r["total"] and r["facets"]["department"] == {"d-sec": r["total"]}

        # picking a department keeps the other departments' counts (each facet ignores its own filter)
        allr = c.get("/inventory").json()["facets"]["department"]
        one = c.get("/inventory", params={"department": "d-sec"}).json()
        assert one["facets"]["department"] == allr and one["total"] == allr["d-sec"]

        assert c.get("/inventory", params={"limit": 5, "sort": "cost_now_eur"}).json()["rows"][0]["id"] == "item:fences"
