"""
What the UI shows, computed from the agent's messages and the synthetic
network: cell health for the map, the investigation progress strip, the
transcript, the metric and KPI tiles, the KPI chart's change markers and the
closing card. Everything is plain JSON-able data, so the TypeScript front end
(frontend/) only draws it.

The rules and thresholds here decide what the console shows (cell status,
progress steps, tile deltas); the front end applies none of its own.
"""

from __future__ import annotations

import json
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage

from src.agent import strip_reasoning
from src.context import DemoContext
from src.network import pm
from src.network.oss import MockOSS
from src.network.scenarios import DEFAULT_SCENARIO, SCENARIOS, SERVING_CELL

SAMPLE_QUESTIONS = [
    "Handover success on GNB1042-C1 dropped this morning. Why?",
    "Which cells have degraded KPIs in the last hour?",
    "Is any active alarm affecting customers right now?",
]

# Shown instead of SAMPLE_QUESTIONS once the incident is resolved.
FOLLOW_UP_QUESTIONS = [
    "Write the ticket note for this incident.",
    "Are any cells below target right now?",
    "Check the PCIs within two hops of SC1188-C1 for any remaining conflicts.",
]

# Investigation stages and the tools that show each one has happened.
STAGES = [
    ("Triage", {"get_network_summary", "get_alarms", "get_kpis"}),
    ("Evidence", {"get_ho_relations", "get_neighbors", "get_cell_config"}),
    ("Analysis", {"run_python"}),
    ("History", {"get_cm_changes"}),
    ("Proposal", {"propose_cm_change"}),
]

# Healthy cells dip to ~93% in a quiet ROP; the staged fault sits near 82%.
HO_TARGET_PCT = 92.0
HO_CRITICAL_PCT = 85.0

# Changes smaller than this (percentage points) are ROP-to-ROP noise, so the
# metric tiles show them in grey instead of red or green.
NOISE_PTS = {"ho_sr_pct": 1.0, "drop_rate_pct": 0.1}

AUDIT_LINES_SHOWN = 40


# --- network health -----------------------------------------------------------

def status_of(ho_sr: float | None) -> str:
    if ho_sr is None or ho_sr != ho_sr:  # None or NaN
        return "No data"
    if ho_sr >= HO_TARGET_PCT:
        return "Healthy"
    return "Degraded" if ho_sr >= HO_CRITICAL_PCT else "Critical"


def cell_health(oss: MockOSS) -> list[dict[str, Any]]:
    """One row per cell in service: position, PCI and latest-ROP KPIs."""
    net = oss.net
    rops = pm.completed_rops(net, oss.now)
    rows = []
    for cid in net.cells_at(oss.now):
        cell = net.cells[cid]
        site = net.sites[cell.site_id]
        k = pm.cell_kpis_for_rop(net, cid, rops[-1], oss.seed) if rops and rops[-1] >= cell.created_at else {}
        rows.append({
            "cell_id": cid,
            "site_id": cell.site_id,
            "kind": site.kind,
            "x": site.x_km,
            "y": site.y_km,
            "azimuth": cell.azimuth,
            "pci": net.pci_at(cid, oss.now),
            "ho_sr_pct": k.get("ho_sr_pct"),
            "drop_rate_pct": k.get("drop_rate_pct"),
            "prb_util_dl_pct": k.get("prb_util_dl_pct"),
            "status": status_of(k.get("ho_sr_pct")),
        })
    return rows


def unhealthy_cells(health: list[dict[str, Any]]) -> list[str]:
    return [c["cell_id"] for c in health if c["status"] in ("Degraded", "Critical")]


def metrics(health: list[dict[str, Any]], active_alarms: int, changes_applied: int) -> list[dict[str, str]]:
    """The five tiles under the header."""
    below = unhealthy_cells(health)
    ho = [c["ho_sr_pct"] for c in health if c["ho_sr_pct"] is not None]
    return [
        {"label": "Cells in service", "value": str(len(health))},
        {"label": "Network HO success", "value": f"{sum(ho) / len(ho):.1f}%" if ho else "n/a",
         "help": "Mean across cells, latest complete 15-minute ROP"},
        {"label": "Cells below target", "value": str(len(below)),
         "help": f"Handover success under {HO_TARGET_PCT:.0f}% in the latest ROP: " + (", ".join(below) or "none")},
        {"label": "Active alarms", "value": str(active_alarms)},
        {"label": "Changes by agent", "value": str(changes_applied),
         "help": "Configuration changes applied after an engineer approved them"},
    ]


# --- the investigation -------------------------------------------------------

def text_of(content) -> str:
    if isinstance(content, list):
        return "".join(p.get("text", "") if isinstance(p, dict) else str(p) for p in content)
    return content or ""


def short_args(args: dict) -> str:
    shown = {k: v for k, v in args.items() if k not in ("code", "reason")}
    return ", ".join(f"{k}={v!r}" for k, v in shown.items())


def step_label(msg: BaseMessage) -> str | None:
    """One line for the live "Agent working" box while a run streams."""
    if isinstance(msg, AIMessage):
        if msg.tool_calls:
            return " · ".join(f"Calling `{tc['name']}({short_args(tc['args'])})`" for tc in msg.tool_calls)
        if strip_reasoning(text_of(msg.content)):
            return "Writing the answer"
    if isinstance(msg, ToolMessage):
        return f"`{msg.name}` returned {len(text_of(msg.content))} characters"
    return None


def investigation_steps(messages: list, waiting_for_approval: bool) -> list[tuple[str, str]]:
    """Progress strip states, derived from the tools the agent has called."""
    calls = [tc["name"] for m in messages if isinstance(m, AIMessage) for tc in m.tool_calls]
    called = set(calls)
    steps = [(label, "done" if called & tools else "todo") for label, tools in STAGES]

    decision = next((text_of(m.content) for m in reversed(messages)
                     if isinstance(m, ToolMessage) and m.name == "propose_cm_change"
                     and text_of(m.content).startswith(("APPLIED", "The engineer REJECTED"))), "")
    if waiting_for_approval:
        steps[-1] = ("Proposal", "done")
        steps.append(("Awaiting", "active"))
    elif decision.startswith("APPLIED"):
        steps.append(("Approved", "done"))
    elif decision:
        steps.append(("Rejected", "stopped"))
    else:
        steps.append(("Approval", "todo"))

    applied_at = max((i for i, m in enumerate(messages) if isinstance(m, ToolMessage)
                      and m.name == "propose_cm_change" and text_of(m.content).startswith("APPLIED")), default=None)
    verified = applied_at is not None and any(
        isinstance(m, AIMessage) and any(tc["name"] == "get_kpis" for tc in m.tool_calls)
        for m in messages[applied_at:])
    steps.append(("Verified", "done" if verified else "todo"))
    return steps


def empty_answer_reason(m: AIMessage, raw: str, llm_max_tokens: int) -> str:
    """A reply with no visible answer: say why instead of showing nothing."""
    if (m.response_metadata or {}).get("finish_reason") == "length":
        return (f"The model ran out of tokens (LLM_MAX_TOKENS={llm_max_tokens}) before it answered. "
                "Raise LLM_MAX_TOKENS or ask a narrower question.")
    if raw.strip():
        return "The model only reasoned and gave no answer. Ask again or rephrase the question."
    return "The model returned an empty reply. Ask again or rephrase the question."


def tool_call_view(tc: dict, result: ToolMessage | None, sandbox: str) -> dict[str, Any]:
    args = tc.get("args") or {}
    is_python = tc["name"] == "run_python"
    out = None if result is None else text_of(result.content)
    return {
        "id": tc.get("id"),
        "name": tc["name"],
        "label": f"{tc['name']}({short_args(args)})",
        "code": args.get("code", "") if is_python else None,
        "datasets": list(args.get("datasets") or []) if is_python else None,
        "sandbox": sandbox if is_python else None,
        "result": out,  # None: still waiting (the paused propose_cm_change)
        "result_format": "code" if is_python or (out or "").lstrip().startswith("{") else "markdown",
    }


def transcript(messages: list, sandbox: str, llm_max_tokens: int) -> list[dict[str, Any]]:
    results = {m.tool_call_id: m for m in messages if isinstance(m, ToolMessage)}
    items: list[dict[str, Any]] = []
    for m in messages:
        if isinstance(m, HumanMessage):
            items.append({"kind": "user", "text": text_of(m.content)})
        elif isinstance(m, AIMessage):
            raw = text_of(m.content)
            text = strip_reasoning(raw)
            if not text and not m.tool_calls:
                items.append({"kind": "empty_answer", "why": empty_answer_reason(m, raw, llm_max_tokens),
                              "reasoning": raw[-6000:] if raw.strip() else None})
                continue
            items.append({"kind": "assistant", "text": text,
                          "tool_calls": [tool_call_view(tc, results.get(tc["id"]), sandbox) for tc in m.tool_calls]})
    return items


def conversation(messages: list, interrupts: list, sandbox: str, llm_max_tokens: int) -> dict[str, Any]:
    """The left column: transcript, progress strip and the pending approval."""
    return {
        "transcript": transcript(messages, sandbox, llm_max_tokens),
        "steps": investigation_steps(messages, bool(interrupts)),
        "approval": interrupts[0].value if interrupts else None,
    }


def resolution(ctx: DemoContext) -> dict[str, str] | None:
    """Closing card once the fix is verified: what changed, who approved it, the effect."""
    approved = [e for e in ctx.audit.entries if e.get("kind") == "cm_change" and e.get("decision") == "approved"]
    if not approved:
        return None
    last = approved[-1]
    kpis = ctx.oss.get_kpis(SERVING_CELL)
    before = [r for r in kpis if r["rop_start"] < last["network_time"]]
    effect = (f"HO success on {SERVING_CELL}: {before[-1]['ho_sr_pct']:.1f}% → {kpis[-1]['ho_sr_pct']:.1f}%"
              if before else "")
    return {
        "change": f"{last['cell_id']} {last['attribute']} {last['old']} → {last['new']}",
        "approval": f"approved by {last.get('approver', 'operator')} at {last['network_time']}",
        "effect": effect,
    }


# --- one cell ----------------------------------------------------------------

def change_events(oss: MockOSS, cell: str, presenter: bool) -> list[dict[str, str]]:
    """CM changes on this cell or its neighbours, for markers on the KPI chart.
    Outside presenter mode only the agent's own changes are marked, so the
    chart doesn't give the root cause away."""
    nearby = {cell, *oss.net.neighbors(cell, oss.now)}
    events = []
    for c in oss.get_cm_changes():
        if c["cell_id"] not in nearby or not (presenter or str(c["source"]).startswith("noc-agent")):
            continue
        if c["change"] == "cell created":
            short = full = f"{c['cell_id']} created"
        else:
            short = f"{c['change']} {c['old_value']}→{c['new_value']}"
            full = f"{c['cell_id']} {short}"
        events.append({"time": c["time"], "short": short, "label": full})
    return events


def _mean(rows: list[dict[str, Any]], col: str) -> float | None:
    values = [r[col] for r in rows if r[col] is not None]
    return sum(values) / len(values) if values else None


def vs_night(latest: dict, night: list[dict], col: str, noise: float, color: str, decimals: int):
    """Delta text and colour for a KPI tile, against the pre-fault night average."""
    base = _mean(night, col)
    if base is None or latest[col] is None:
        return None, "off"
    diff = latest[col] - base
    return f"{diff:+.{decimals}f}", ("off" if abs(diff) < noise else color)


def _pct(value: float | None, decimals: int) -> str:
    return "n/a" if value is None else f"{value:.{decimals}f}%"


def kpi_tiles(kpis: list[dict[str, Any]]) -> list[dict[str, Any]] | None:
    """HO success, drop rate and PRB tiles for the selected cell.
    delta_color: normal (up is good), inverse (up is bad) or off (grey)."""
    if not kpis:
        return None
    latest = kpis[-1]
    night = [r for r in kpis if r["rop_start"] < "07:00"]
    recent = kpis[-24:]
    ho_delta, ho_color = vs_night(latest, night, "ho_sr_pct", NOISE_PTS["ho_sr_pct"], "normal", 1)
    drop_delta, drop_color = vs_night(latest, night, "drop_rate_pct", NOISE_PTS["drop_rate_pct"], "inverse", 2)
    return [
        {"label": "HO success", "value": _pct(latest["ho_sr_pct"], 1), "delta": ho_delta,
         "delta_color": ho_color, "trend": [r["ho_sr_pct"] for r in recent], "chart": "line"},
        {"label": "Drop rate", "value": _pct(latest["drop_rate_pct"], 2), "delta": drop_delta,
         "delta_color": drop_color, "trend": [r["drop_rate_pct"] for r in recent], "chart": "line"},
        {"label": "PRB util DL", "value": _pct(latest["prb_util_dl_pct"], 0), "delta": None,
         "delta_color": "off", "trend": [r["prb_util_dl_pct"] for r in recent], "chart": "area"},
    ]


def cell_detail(oss: MockOSS, cell_id: str, presenter: bool) -> dict[str, Any]:
    """KPI tiles and trend for one cell (raises UnknownCellError)."""
    cid = oss.resolve_cell(cell_id)
    kpis = oss.get_kpis(cid)
    return {
        "cell_id": cid,
        "kpis": [{k: r[k] for k in ("rop_start", "ho_sr_pct", "drop_rate_pct", "prb_util_dl_pct")} for r in kpis],
        "tiles": kpi_tiles(kpis),
        "latest_rop": kpis[-1]["rop_start"] if kpis else None,
        "events": change_events(oss, cid, presenter),
    }


# --- side panels ---------------------------------------------------------------

def sorted_alarms(alarms: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Active alarms first, each group by time raised."""
    return sorted(alarms, key=lambda a: (a["state"] != "ACTIVE", a["raised_at"]))


def audit_lines(entries: list[dict[str, Any]]) -> list[dict[str, str]]:
    """The newest audit entries, newest first, one short line each."""
    lines = []
    for e in reversed(entries[-AUDIT_LINES_SHOWN:]):
        what = e.get("tool") or f"{e['kind']}: {e.get('decision')}"
        args = json.dumps(e.get("args", ""), default=str)
        lines.append({"time": e["network_time"], "what": what, "args": args[:160]})
    return lines


def presenter_view(oss: MockOSS) -> dict[str, Any]:
    """The Presenter tab: the staged root cause, live PCI conflicts and today's CM changes."""
    return {
        "summary": SCENARIOS[DEFAULT_SCENARIO].summary,
        "conflicts": [{"seen_from": cid, **issue} for cid, issues in oss.pci_conflicts().items() for issue in issues],
        # As strings: the values mix ints and text.
        "changes": [{k: str(v) for k, v in c.items()} for c in oss.get_cm_changes()],
    }
