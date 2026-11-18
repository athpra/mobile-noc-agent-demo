"""
The web UI's API, driven the way the browser drives it: a whole incident over
HTTP with the scripted model from test_agent_flow (no LLM needed).
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app import FRONTEND_DIST, create_app
from src.config import Settings
from src.network.scenarios import SERVING_CELL, SMALL_CELL
from src.ui import views
from tests.test_agent_flow import ScriptedModel, script


def make_client(tmp_path, final_text: str = "Symptom: ... Verification: recovered.") -> TestClient:
    settings = Settings("http://unused", "scripted", 0.0, "local", 7, tmp_path / "audit.jsonl")
    model = ScriptedModel(script=script(final_text))
    return TestClient(create_app(settings, model_factory=lambda _settings: model))


def new_session(client: TestClient) -> str:
    r = client.post("/api/sessions")
    assert r.status_code == 201
    return r.json()["session_id"]


def follow(client: TestClient, sid: str) -> list[tuple[str, dict]]:
    """Reads the run's server-sent events up to `done`."""
    events, name = [], None
    with client.stream("GET", f"/api/sessions/{sid}/events") as r:
        assert r.headers["content-type"].startswith("text/event-stream")
        for line in r.iter_lines():
            if line.startswith("event: "):
                name = line[len("event: "):]
            elif line.startswith("data: "):
                events.append((name, json.loads(line[len("data: "):])))
                if name == "done":
                    break
    return events


def state(client: TestClient, sid: str, presenter: bool = False) -> dict:
    r = client.get(f"/api/sessions/{sid}/state", params={"presenter": presenter})
    assert r.status_code == 200
    return r.json()


def test_incident_from_question_to_verified_fix(tmp_path):
    client = make_client(tmp_path)
    sid = new_session(client)

    s = state(client, sid)
    assert s["header"]["live"] and s["setup_error"] is None
    assert s["transcript"] == [] and s["approval"] is None
    assert [label for label, _ in s["steps"]] == [
        "Triage", "Evidence", "Analysis", "History", "Proposal", "Approval", "Verified"]
    below = next(m for m in s["metrics"] if m["label"] == "Cells below target")
    assert SERVING_CELL in below["help"]
    assert s["suggestions"] == views.SAMPLE_QUESTIONS

    assert client.post(f"/api/sessions/{sid}/messages", json={"question": "Why did HO drop?"}).status_code == 202
    events = follow(client, sid)
    labels = [d["label"] for name, d in events if name == "step"]
    assert any("propose_cm_change" in label for label in labels)
    assert any(name == "progress" for name, _ in events)
    assert events[-1] == ("done", {"error": None})

    s = state(client, sid)
    approval = s["approval"]
    assert approval["cell_id"] == SMALL_CELL and approval["proposed_value"] == 401
    assert "+  nRPCI: 401" in approval["diff"]
    assert ["Awaiting", "active"] in s["steps"]
    python = next(tc for item in s["transcript"] if item["kind"] == "assistant"
                  for tc in item["tool_calls"] if tc["name"] == "run_python")
    assert "pd.read_csv" in python["code"] and python["sandbox"] == "local"
    assert "GNB1043-C1" in python["result"] and python["result_format"] == "code"

    # Nothing else can run while the change waits for a decision.
    assert client.post(f"/api/sessions/{sid}/messages", json={"question": "And now?"}).status_code == 409

    r = client.post(f"/api/sessions/{sid}/decision", json={"approved": True, "comment": "CR-1"},
                    headers={"X-Forwarded-User": "alice"})
    assert r.status_code == 202
    assert follow(client, sid)[-1][0] == "done"

    s = state(client, sid)
    assert s["approval"] is None
    assert s["steps"][-2:] == [["Approved", "done"], ["Verified", "done"]]
    assert s["resolved"] and s["resolution"]["approval"].startswith("approved by alice at")
    assert s["suggestions"] == views.FOLLOW_UP_QUESTIONS
    assert next(m for m in s["metrics"] if m["label"] == "Changes by agent")["value"] == "1"
    assert s["transcript"][-1]["text"].startswith("Symptom")

    log = client.get(f"/api/sessions/{sid}/audit.jsonl")
    assert "attachment" in log.headers["content-disposition"]
    entries = [json.loads(line) for line in log.text.splitlines()]
    assert any(e.get("decision") == "approved" and e.get("approver") == "alice" for e in entries)
    assert s["audit"]["count"] == len(entries)


def test_rejection_changes_nothing(tmp_path):
    client = make_client(tmp_path, "Rejected; no change made.")
    sid = new_session(client)
    assert client.post(f"/api/sessions/{sid}/decision", json={"approved": True}).status_code == 409

    client.post(f"/api/sessions/{sid}/messages", json={"question": "Why did HO drop?"})
    follow(client, sid)
    client.post(f"/api/sessions/{sid}/decision", json={"approved": False, "comment": "wait for planning"})
    follow(client, sid)

    s = state(client, sid, presenter=True)
    assert ["Rejected", "stopped"] in s["steps"] and not s["resolved"]
    assert s["presenter"]["conflicts"], "the PCI clash is still there"
    assert s["network"]["conflicts"]


def test_cell_detail_marks_root_cause_only_for_presenter(tmp_path):
    client = make_client(tmp_path)
    sid = new_session(client)

    plain = client.get(f"/api/sessions/{sid}/cells/{SERVING_CELL}").json()
    assert plain["events"] == []
    ho = plain["tiles"][0]
    assert ho["label"] == "HO success" and ho["delta"].startswith("-") and ho["delta_color"] == "normal"
    assert len(ho["trend"]) == 24 and plain["latest_rop"] == "10:45"

    shown = client.get(f"/api/sessions/{sid}/cells/{SERVING_CELL}", params={"presenter": True}).json()
    assert {"time": "07:02", "short": f"{SMALL_CELL} created", "label": f"{SMALL_CELL} created"} in shown["events"]

    assert client.get(f"/api/sessions/{sid}/cells/GNB9999-C1").status_code == 404


def test_unknown_session_and_reset(tmp_path):
    client = make_client(tmp_path)
    assert client.get("/api/sessions/nope/state").status_code == 404
    sid = new_session(client)
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert client.get(f"/api/sessions/{sid}/state").status_code == 404


def test_no_model_configured_shows_setup_message(tmp_path):
    settings = Settings("", "", 0.0, "local", 7, tmp_path / "audit.jsonl")
    client = TestClient(create_app(settings))
    sid = new_session(client)
    s = state(client, sid)
    assert not s["header"]["live"] and "CAII_BASE_URL" in s["setup_error"]
    assert client.post(f"/api/sessions/{sid}/messages", json={"question": "Hi"}).status_code == 503


@pytest.mark.skipif(not (FRONTEND_DIST / "index.html").is_file(), reason="front end not built")
def test_serves_front_end(tmp_path):
    r = make_client(tmp_path).get("/")
    assert r.status_code == 200 and '<div id="root">' in r.text
