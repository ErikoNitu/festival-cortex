"""budget.proposal: the pre-event budget the general director approves. Pure function.

Every procurement recommendation and the staffing forecast become budget lines, grouped by
department. For each line the director sees what it costs if approved in time (p50), the
contingency up to p90, the date by which it must be approved (order_by minus an approval buffer)
and what it costs if it is approved too late (emergency buying, broken down by cause).
The p50-p90 band is a separate contingency reserve, not money spent "just in case".
"""

from __future__ import annotations

import datetime as dt

APPROVAL_BUFFER_DAYS = 7  # approval must come this long before the order date


def budget_proposal(recs: list[dict], staffing: dict | None, rules: dict, as_of: dt.date) -> dict:
    """recs: procurement recommendations (with entity, quantity, quantity_p90, order_by,
    cost_at_order_by_eur, cost_late_eur, loss_breakdown, department, category).
    rules: procurement.ITEM_RULES (unit prices for the contingency)."""
    lines = []
    for r in recs:
        qty, q90 = float(r["quantity"]), float(r.get("quantity_p90") or r["quantity"])
        unit_price = (float(r["cost_at_order_by_eur"]) / qty) if qty else 0.0
        if not unit_price:
            unit_price = float(rules.get(r["entity"], {}).get("base_price", 0))
        cost = float(r["cost_at_order_by_eur"])
        contingency = max(0.0, (q90 - qty) * unit_price)
        order_by = dt.date.fromisoformat(r["order_by"])
        approve_by = max(as_of, order_by - dt.timedelta(days=APPROVAL_BUFFER_DAYS))
        lines.append({
            "item": r["entity"],
            "label": r.get("label", r["entity"]),
            "department": r.get("department", "logistică"),
            "category": r.get("category", "închiriere"),
            "quantity": qty,
            "unit": r.get("unit"),
            "cost_eur": round(cost),
            "contingency_eur": round(contingency),
            "approve_by": approve_by.isoformat(),
            "order_by": r["order_by"],
            "cost_if_late_eur": round(float(r["cost_late_eur"])),
            "savings_eur": round(float(r["cost_late_eur"]) - cost),
            "loss_breakdown": r.get("loss_breakdown", {}),
            "status": "propus",
        })
    if staffing:
        lines.append({
            "item": "staff:shifts",
            "label": "personal pe ture (după prognoza pe zone și ore)",
            "department": "resurse umane",
            "category": "personal",
            "quantity": float(staffing.get("staff_hours", 0)),
            "unit": "ore-om",
            "cost_eur": round(float(staffing.get("cost_eur", 0))),
            "contingency_eur": 0,
            "approve_by": as_of.isoformat(),
            "order_by": as_of.isoformat(),
            "cost_if_late_eur": round(float(staffing.get("flat_cost_eur", 0))),
            "savings_eur": round(float(staffing.get("savings_eur", 0))),
            "loss_breakdown": {"flat_staffing_eur": round(float(staffing.get("flat_cost_eur",
                                                                                0)))},
            "status": "propus",
        })
    lines.sort(key=lambda x: (x["approve_by"], -x["savings_eur"]))
    by_dept: dict[str, dict] = {}
    for ln in lines:
        d = by_dept.setdefault(ln["department"], {"cost_eur": 0, "contingency_eur": 0,
                                                 "savings_eur": 0, "lines": 0})
        d["cost_eur"] += ln["cost_eur"]
        d["contingency_eur"] += ln["contingency_eur"]
        d["savings_eur"] += ln["savings_eur"]
        d["lines"] += 1
    total = sum(x["cost_eur"] for x in lines)
    return {
        "lines": lines,
        "by_department": by_dept,
        "total_eur": total,
        "contingency_eur": sum(x["contingency_eur"] for x in lines),
        "total_if_late_eur": sum(x["cost_if_late_eur"] for x in lines),
        "savings_eur": sum(x["savings_eur"] for x in lines),
        "next_approval_by": lines[0]["approve_by"] if lines else None,
    }
