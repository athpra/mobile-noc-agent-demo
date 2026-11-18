"""
Mobile NOC Agent: web server for the React + TypeScript front end (frontend/).

The browser talks to a small JSON API here; nothing in this file changes how
the agent, its tools or the synthetic network behave. Each browser tab gets
its own session (synthetic network, agent thread, audit log). An agent run happens in a worker thread and reports
progress as server-sent events, so the page stays live while the agent works
and a reload does not cut the run short.

The same process serves the built front end (frontend/dist), so the whole app
runs on one port. Launched in Cloudera AI Workbench by launch_app.py.
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from langchain_core.language_models import BaseChatModel
from langgraph.errors import GraphRecursionError
from langgraph.types import Command
from pydantic import BaseModel, Field

from src.agent import build_agent, open_checkpointer, pending_interrupts, run_config
from src.config import PROJECT_ROOT, Settings, TokenUnavailableError, load_settings
from src.context import DemoContext
from src.llm import build_chat_model
from src.network.oss import UnknownCellError
from src.network.scenarios import DEFAULT_SCENARIO, SCENARIOS, SERVING_CELL
from src.ui import views

FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

SESSION_IDLE_S = 6 * 3600   # sessions untouched this long are dropped
MAX_SESSIONS = 200
EVENT_POLL_S = 0.2
KEEPALIVE_S = 15            # comment lines keep proxies from closing a quiet stream

MISSING_BUILD = """<!doctype html><title>Mobile NOC Agent</title>
<body style="font-family:system-ui;background:#ffffff;color:#1b2733;padding:2rem">
<h1>Front end not built</h1>
<p>Run <code>npm ci</code> and <code>npm run build</code> in <code>frontend/</code>, then reload.</p>"""


def approver_name(headers: Mapping[str, str]) -> str:
    """Who approved a change, from the identity header the proxy sets."""
    for key in ("Remote-User", "X-Forwarded-User", "X-Auth-Request-User"):
        if headers.get(key):
            return headers[key]
    return os.environ.get("HADOOP_USER_NAME") or "operator"


@dataclass
class Run:
    """One agent run (a question or an approval decision) and the progress
    events it has produced. The browser follows it through GET .../events."""

    id: str
    question: str | None
    snapshot: dict[str, Any]          # the conversation as it was when the run started
    steps: list | None = None         # latest progress strip
    events: list[dict[str, Any]] = field(default_factory=list)
    done: bool = False
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def emit(self, event: str, data: dict[str, Any]) -> None:
        with self._lock:
            self.events.append({"id": f"{self.id}:{len(self.events)}", "event": event, "data": data})
            if event == "done":
                self.done = True

    def since(self, index: int) -> list[dict[str, Any]]:
        with self._lock:
            return self.events[index:]


@dataclass
class Session:
    key: str                          # unguessable id the browser holds
    thread_id: str
    ctx: DemoContext
    last_error: str | None = None
    run: Run | None = None
    touched: float = field(default_factory=time.monotonic)
    lock: threading.Lock = field(default_factory=threading.Lock)

    @property
    def running(self) -> bool:
        return self.run is not None and not self.run.done


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=4000)


class Decision(BaseModel):
    approved: bool
    comment: str = Field(default="", max_length=1000)


def _sse(event: dict[str, Any]) -> str:
    return f"id: {event['id']}\nevent: {event['event']}\ndata: {json.dumps(event['data'], default=str)}\n\n"


def create_app(settings: Settings | None = None,
               model_factory: Callable[[Settings], BaseChatModel] | None = None) -> FastAPI:
    """The web app. Tests pass their own settings and a scripted model."""
    settings = settings or load_settings()
    make_model = model_factory or build_chat_model
    checkpointer = open_checkpointer()
    sessions: dict[str, Session] = {}
    sessions_lock = threading.Lock()

    app = FastAPI(title="Mobile NOC Agent", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)

    # --- sessions ------------------------------------------------------------

    def drop(session: Session) -> None:
        sessions.pop(session.key, None)
        checkpointer.delete_thread(session.thread_id)

    def new_session() -> Session:
        sid = uuid.uuid4().hex[:8]
        session = Session(key=secrets.token_urlsafe(18), thread_id=f"noc-{sid}",
                          ctx=DemoContext.create(settings, sid))
        with sessions_lock:
            now = time.monotonic()
            for old in sorted((s for s in sessions.values() if not s.running), key=lambda s: s.touched):
                if now - old.touched > SESSION_IDLE_S or len(sessions) >= MAX_SESSIONS:
                    drop(old)
            sessions[session.key] = session
        return session

    def get_session(key: str) -> Session:
        with sessions_lock:
            session = sessions.get(key)
        if session is None:
            raise HTTPException(404, "Unknown session. Start a new one.")
        session.touched = time.monotonic()
        return session

    def get_agent(session: Session):
        """Returns (agent, setup_error). Built per request so the model client
        always carries the current workload token."""
        if not settings.llm_configured:
            return None, "Set CAII_BASE_URL and CAII_MODEL_NAME to connect a model endpoint."
        try:
            return build_agent(session.ctx, make_model(settings), checkpointer), None
        except TokenUnavailableError as exc:
            return None, str(exc)

    def require_agent(session: Session):
        agent, setup_error = get_agent(session)
        if agent is None:
            raise HTTPException(503, f"Model endpoint not ready. {setup_error}")
        return agent

    def read_conversation(session: Session, agent) -> tuple[list, list]:
        if agent is None:
            return [], []
        cfg = run_config(session.thread_id)
        snap = agent.get_state(cfg)
        messages = snap.values.get("messages", []) if snap.values else []
        return messages, pending_interrupts(agent, cfg)

    def conversation(session: Session, messages: list, interrupts: list) -> dict[str, Any]:
        return views.conversation(messages, interrupts, session.ctx.sandbox.name, settings.llm_max_tokens)

    # --- agent runs ----------------------------------------------------------

    def execute(session: Session, run: Run, agent, payload, history: list) -> None:
        """Streams one agent run, publishing a step label per message and the
        progress strip after every graph update."""
        live = list(history)
        try:
            for update in agent.stream(payload, run_config(session.thread_id), stream_mode="updates"):
                for node, data in update.items():
                    if node == "__interrupt__" or not isinstance(data, dict):
                        continue
                    for msg in data.get("messages", []):
                        live.append(msg)
                        label = views.step_label(msg)
                        if label:
                            run.emit("step", {"label": label})
                    run.steps = views.investigation_steps(live, False)
                    run.emit("progress", {"steps": run.steps})
        except GraphRecursionError:
            session.last_error = "The agent used too many steps without finishing. Ask a narrower question."
        except Exception as exc:  # noqa: BLE001 - endpoint/auth errors belong in the UI
            session.last_error = f"{type(exc).__name__}: {exc}"
        finally:
            run.emit("done", {"error": session.last_error})

    def start_run(session: Session, agent, payload, question: str | None,
                  messages: list, interrupts: list) -> Run:
        """Caller holds session.lock and has checked no run is active."""
        run = Run(id=secrets.token_hex(4), question=question,
                  snapshot=conversation(session, messages, interrupts))
        session.run = run
        session.last_error = None
        threading.Thread(target=execute, args=(session, run, agent, payload, messages),
                         name=f"agent-{session.thread_id}", daemon=True).start()
        return run

    # --- API -----------------------------------------------------------------

    @app.post("/api/sessions", status_code=201)
    def create_session() -> dict[str, str]:
        return {"session_id": new_session().key}

    @app.delete("/api/sessions/{key}", status_code=204)
    def delete_session(key: str) -> Response:
        session = get_session(key)
        if session.running:
            raise HTTPException(409, "The agent is still working. Wait for it to finish.")
        with sessions_lock:
            drop(session)
        return Response(status_code=204)

    @app.get("/api/sessions/{key}/state")
    def state(key: str, presenter: bool = False) -> dict[str, Any]:
        """Everything the page shows, in one response."""
        session = get_session(key)
        ctx = session.ctx
        agent, setup_error = get_agent(session)
        run = session.run if session.running else None
        if run is not None:
            # The run thread is writing the conversation; show it as it was
            # when the run started (the browser follows the run's events).
            conv = dict(run.snapshot, approval=None)
            if run.steps:
                conv["steps"] = run.steps
        else:
            conv = conversation(session, *read_conversation(session, agent))

        health = views.cell_health(ctx.oss)
        active_alarms = ctx.oss.get_alarms(active_only=True)
        # Resolved: a change was approved, the agent re-checked the KPIs, and every cell is back on target.
        resolved = (run is None and ctx.changes_applied > 0 and conv["steps"][-1][1] == "done"
                    and not views.unhealthy_cells(health))
        entries = ctx.audit.entries
        return {
            "thread_id": session.thread_id,
            "header": {
                "network_time": ctx.network_time,
                "date": f"{ctx.oss.day_start:%d %b %Y}",
                "model": settings.caii_model_name or None,
                "sandbox": ctx.sandbox.name,
                "sandbox_isolated": ctx.sandbox.isolated,
                "live": agent is not None,
            },
            "scenario": {"title": SCENARIOS[DEFAULT_SCENARIO].title},
            "setup_error": setup_error,
            "last_error": session.last_error,
            "metrics": views.metrics(health, len(active_alarms), ctx.changes_applied),
            **conv,
            "resolved": resolved,
            "resolution": views.resolution(ctx) if resolved else None,
            "suggestions": views.FOLLOW_UP_QUESTIONS if resolved else views.SAMPLE_QUESTIONS,
            "network": {
                "cells": health,
                "conflicts": ctx.oss.pci_conflicts() if presenter else None,
                "default_cell": SERVING_CELL,
                "ho_target_pct": views.HO_TARGET_PCT,
                "ho_critical_pct": views.HO_CRITICAL_PCT,
            },
            "alarms": {"items": views.sorted_alarms(ctx.oss.get_alarms()), "active": len(active_alarms)},
            "audit": {"count": len(entries), "lines": views.audit_lines(entries)},
            "presenter": views.presenter_view(ctx.oss) if presenter else None,
            "run": {"active": run is not None, "question": run.question if run else None},
        }

    @app.get("/api/sessions/{key}/cells/{cell_id}")
    def cell(key: str, cell_id: str, presenter: bool = False) -> dict[str, Any]:
        session = get_session(key)
        try:
            return views.cell_detail(session.ctx.oss, cell_id, presenter)
        except UnknownCellError as exc:
            raise HTTPException(404, str(exc)) from exc

    @app.post("/api/sessions/{key}/messages", status_code=202)
    def ask(key: str, body: Question) -> dict[str, str]:
        session = get_session(key)
        question = body.question.strip()
        if not question:
            raise HTTPException(422, "Ask a question.")
        agent = require_agent(session)
        with session.lock:
            if session.running:
                raise HTTPException(409, "The agent is already working. Wait for it to finish.")
            messages, interrupts = read_conversation(session, agent)
            if interrupts:
                raise HTTPException(409, "Approve or reject the change first.")
            payload = {"messages": [{"role": "user", "content": question}]}
            run = start_run(session, agent, payload, question, messages, interrupts)
        return {"run_id": run.id}

    @app.post("/api/sessions/{key}/decision", status_code=202)
    def decide(key: str, body: Decision, request: Request) -> dict[str, str]:
        session = get_session(key)
        agent = require_agent(session)
        with session.lock:
            if session.running:
                raise HTTPException(409, "The agent is already working. Wait for it to finish.")
            messages, interrupts = read_conversation(session, agent)
            if not interrupts:
                raise HTTPException(409, "No change is waiting for approval.")
            decision = {"approved": body.approved, "comment": body.comment, "approver": approver_name(request.headers)}
            run = start_run(session, agent, Command(resume=decision), None, messages, interrupts)
        return {"run_id": run.id}

    @app.get("/api/sessions/{key}/events")
    async def events(key: str, request: Request) -> StreamingResponse:
        """Server-sent events for the current run: step, progress, then done.
        A reconnect (Last-Event-ID) resumes where it left off."""
        session = get_session(key)
        run = session.run
        start = 0
        last = request.headers.get("last-event-id", "")
        if run is not None and last.startswith(f"{run.id}:"):
            try:
                start = int(last.split(":", 1)[1]) + 1
            except ValueError:
                start = 0

        async def stream():
            yield "retry: 3000\n\n"
            if run is None:
                yield _sse({"id": "none", "event": "done", "data": {"error": None}})
                return
            index, quiet = start, 0.0
            while True:
                batch = run.since(index)
                for event in batch:
                    yield _sse(event)
                    if event["event"] == "done":
                        return
                index += len(batch)
                if await request.is_disconnected():
                    return
                await asyncio.sleep(EVENT_POLL_S)
                quiet = 0.0 if batch else quiet + EVENT_POLL_S
                if quiet >= KEEPALIVE_S:
                    quiet = 0.0
                    yield ": keep-alive\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.get("/api/sessions/{key}/audit.jsonl")
    def audit_log(key: str) -> Response:
        session = get_session(key)
        body = "\n".join(json.dumps(e, default=str) for e in session.ctx.audit.entries)
        return Response(body, media_type="application/x-ndjson", headers={
            "Content-Disposition": f'attachment; filename="audit-{session.thread_id}.jsonl"'})

    # --- front end -----------------------------------------------------------

    if (FRONTEND_DIST / "index.html").is_file():
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
    else:
        @app.get("/", include_in_schema=False)
        def missing_build() -> HTMLResponse:
            return HTMLResponse(MISSING_BUILD, status_code=503)

    return app


app = create_app()
