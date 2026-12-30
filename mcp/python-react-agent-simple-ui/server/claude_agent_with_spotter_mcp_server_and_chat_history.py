"""
Python agent: Anthropic Claude + the ThoughtSpot MCP server (Spotter 3 or SpotterX),
with saved chat history.

Same agent as `claude_agent_with_spotter_mcp_server.py` (the agent itself lives in
`spotter_core.py`). This version also saves every chat to a small SQLite file, so:

  - chats survive a server restart,
  - the UI can list, reopen, rename and delete past chats,
  - the Analytics Agent's steps are kept for the UI's "Show work" section.

MCP server: https://github.com/thoughtspot/mcp-server
"""

import asyncio
import json
import os
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel

from spotter_core import (
    analytical_sessions,
    conversations,
    create_app,
    forget_conversation,
    valid_session_id,
    run_turn,
    sse_response,
    user_message,
)

app = create_app()

# ════════════════════════════════════════════════════════════════════════════════
# CHAT HISTORY
#
# For the big picture, see "How chat history works" in the README.
#
# For each chat we save three things:
#
#   1. The messages   - every question and reply, so the chat can be shown again and
#                       the AI remembers the context for follow-up questions.
#   2. The charts     - each chart's `iframe_url`, exactly as it arrived, and the
#                       `iframe_url` of each query the Analytics Agent tried (Show work).
#   3. The session    - the chat's current ThoughtSpot session
#                       (`analytical_session_id`), so a follow-up after a restart
#                       continues in the same session.
#
# A chart's session expires 8 hours after the chart is made, but its `iframe_url` also
# names the chart's conversation and creation time. When an older URL is rendered, the
# Visual Embed SDK regenerates the chart, so a reopened chat needs no ThoughtSpot calls.
#
# Where it is stored: a SQLite file next to this script. SQLite comes with Python, so
# there is nothing extra to install.
# ════════════════════════════════════════════════════════════════════════════════

DB_PATH = Path(os.getenv("CHAT_HISTORY_DB", Path(__file__).resolve().parent / "chat_history.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id                    TEXT PRIMARY KEY,
    title                 TEXT NOT NULL,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    analytical_session_id TEXT,
    claude_messages       TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS turns (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,
    content         TEXT NOT NULL DEFAULT '',
    -- JSON [{iframe_url, title}], one per chart in the reply
    answers         TEXT NOT NULL DEFAULT '[]',
    -- JSON list of the Analytics Agent's steps; a query step keeps its `iframe_url`
    work            TEXT NOT NULL DEFAULT '[]',
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS turns_by_conversation ON turns (conversation_id, id);
"""

TITLE_MAX_LEN = 60


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    """A connection that commits on success, rolls back on error and always closes."""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")  # concurrent reads while a turn is written
    conn.execute("PRAGMA foreign_keys=ON")  # so deleting a conversation drops its turns
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def db_init() -> None:
    with db() as conn:
        conn.executescript(SCHEMA)
        # A database from before a column existed is left untouched by CREATE IF NOT
        # EXISTS, so add the missing ones. Columns are only ever added, never changed.
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(turns)")}
        if "work" not in columns:
            conn.execute("ALTER TABLE turns ADD COLUMN work TEXT NOT NULL DEFAULT '[]'")
    print(f"[History] SQLite at {DB_PATH}")


db_init()


def jsonable(value: Any) -> Any:
    """Make a Claude message list JSON-serializable.

    Assistant turns hold SDK block objects. `model_dump` keeps every field the API needs
    on replay - including a thinking block's `signature`, which must come back unchanged.
    """
    dump = getattr(value, "model_dump", None)
    if callable(dump):
        return dump(mode="json", exclude_none=True)
    if isinstance(value, list):
        return [jsonable(item) for item in value]
    if isinstance(value, dict):
        return {key: jsonable(item) for key, item in value.items()}
    return value


def db_start_conversation(conv_id: str, first_message: str) -> None:
    """Create the conversation row if this is its first turn."""
    title = first_message.strip().splitlines()[0][:TITLE_MAX_LEN] or "New chat"
    stamp = now_iso()
    with db() as conn:
        conn.execute(
            """
            INSERT INTO conversations (id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at
            """,
            (conv_id, title, stamp, stamp),
        )


def db_add_turn(
    conv_id: str,
    role: str,
    content: str,
    answers: list[dict],
    work: list[dict] | None = None,
) -> None:
    stamp = now_iso()
    with db() as conn:
        conn.execute(
            "INSERT INTO turns (conversation_id, role, content, answers, work, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (conv_id, role, content, json.dumps(answers), json.dumps(work or []), stamp),
        )
        conn.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (stamp, conv_id))


def db_save_state(
    conv_id: str, claude_messages: list, analytical_session_id: str | None
) -> None:
    """Store the raw Claude history and ThoughtSpot session for the next turn."""
    with db() as conn:
        conn.execute(
            "UPDATE conversations SET claude_messages = ?, analytical_session_id = ?,"
            " updated_at = ? WHERE id = ?",
            (json.dumps(jsonable(claude_messages)), analytical_session_id, now_iso(), conv_id),
        )


def db_load_state(conv_id: str) -> tuple[list, str | None]:
    with db() as conn:
        row = conn.execute(
            "SELECT claude_messages, analytical_session_id FROM conversations WHERE id = ?",
            (conv_id,),
        ).fetchone()
    if not row:
        return [], None
    try:
        messages = json.loads(row["claude_messages"])
    except (ValueError, TypeError):
        messages = []
    return messages, row["analytical_session_id"]


def db_list_conversations(limit: int = 100) -> list[dict]:
    with db() as conn:
        rows = conn.execute(
            """
            SELECT c.id, c.title, c.created_at, c.updated_at,
                   (SELECT COUNT(*) FROM turns t WHERE t.conversation_id = c.id) AS turn_count
            FROM conversations c
            WHERE EXISTS (SELECT 1 FROM turns t WHERE t.conversation_id = c.id)
            ORDER BY c.updated_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


def db_get_conversation(conv_id: str) -> dict | None:
    with db() as conn:
        row = conn.execute(
            "SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?",
            (conv_id,),
        ).fetchone()
        if not row:
            return None
        turns = conn.execute(
            "SELECT role, content, answers, work, created_at FROM turns"
            " WHERE conversation_id = ? ORDER BY id",
            (conv_id,),
        ).fetchall()

    return {
        **dict(row),
        "turns": [
            {
                "role": turn["role"],
                "content": turn["content"],
                "answers": json.loads(turn["answers"] or "[]"),
                "work": json.loads(turn["work"] or "[]"),
                "created_at": turn["created_at"],
            }
            for turn in turns
        ],
    }


def db_delete_conversation(conv_id: str) -> bool:
    with db() as conn:
        return conn.execute("DELETE FROM conversations WHERE id = ?", (conv_id,)).rowcount > 0


def db_rename_conversation(conv_id: str, title: str) -> bool:
    with db() as conn:
        updated = conn.execute(
            "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
            (title.strip()[:TITLE_MAX_LEN] or "New chat", now_iso(), conv_id),
        ).rowcount
    return updated > 0


async def load_conversation_state(conv_id: str) -> list:
    """Claude message history for a conversation: from the in-memory cache, else SQLite
    (e.g. after a restart)."""
    if conv_id not in conversations:
        messages, session_id = await asyncio.to_thread(db_load_state, conv_id)
        conversations[conv_id] = messages
        if valid_session_id(session_id):
            analytical_sessions[conv_id] = session_id
    return conversations[conv_id]


class StreamRecorder:
    """Sends each event to the browser and also keeps a copy to save.

    Saving what the browser received lets a reopened chat match the live one, charts
    included: each is saved as the `iframe_url` it was rendered from.
    """

    def __init__(self, queue: asyncio.Queue) -> None:
        self.queue = queue
        self.text_parts: list[str] = []
        self.answers: list[dict] = []
        self.work: list[dict] = []  # the Analytics Agent's steps, for "Show work"

    def send(self, event: dict) -> None:
        kind = event.get("type")
        if kind == "delta":
            self.text_parts.append(event.get("text") or "")
        elif kind == "answer":
            self.answers.append({"iframe_url": event.get("iframe_url"), "title": event.get("title")})
        elif kind == "work":
            append_work(self.work, event)
        self.queue.put_nowait(event)

    @property
    def text(self) -> str:
        return "".join(self.text_parts)


def append_work(work: list[dict], event: dict) -> None:
    """Add one `work` event to a turn's work list, the way the client does.

    Reasoning prose streams a few words per event, so a `thought` continues the previous
    one instead of starting a new step. The client applies the same rule, which keeps the
    live and reopened views identical.
    """
    kind = event.get("kind")
    text = event.get("text") or ""
    if kind == "thought" and work and work[-1].get("kind") == "thought":
        work[-1]["text"] += text
        return
    step = {"kind": kind, "text": text}
    if event.get("query"):
        step["query"] = event["query"]
    if event.get("iframe_url"):
        step["iframe_url"] = event["iframe_url"]
    work.append(step)


async def persist_turn(conv_id: str, recorder: StreamRecorder, history: list | None) -> None:
    """Store the assistant turn, and the state the next turn needs.

    Also runs when a turn fails or is cancelled: the user turn is already stored, so
    skipping this would leave a question with no visible answer on reopen.
    """
    if recorder.text or recorder.answers or recorder.work:
        await asyncio.to_thread(
            db_add_turn,
            conv_id,
            "assistant",
            recorder.text,
            recorder.answers,
            recorder.work,
        )
    if history is not None:
        await asyncio.to_thread(
            db_save_state, conv_id, history, analytical_sessions.get(conv_id)
        )


class ChatRequest(BaseModel):
    message: str
    response_id: str | None = None
    charts_edited: bool = False  # the user saved a chart edit since their last message


class RenameRequest(BaseModel):
    title: str


@app.post("/api/chat")
async def chat(request: ChatRequest):
    conv_id = request.response_id or str(uuid.uuid4())
    print(f"[Chat] conv {conv_id}: {request.message}")

    history = await load_conversation_state(conv_id)
    messages = history + [user_message(request.message, request.charts_edited)]

    await asyncio.to_thread(db_start_conversation, conv_id, request.message)
    await asyncio.to_thread(db_add_turn, conv_id, "user", request.message, [])

    async def turn(queue: asyncio.Queue) -> None:
        recorder = StreamRecorder(queue)
        await run_turn(
            messages,
            conv_id,
            recorder.send,
            persist=lambda history: persist_turn(conv_id, recorder, history),
            show_work=True,
            charts_edited=request.charts_edited,
        )

    return sse_response(turn)


# ── Chat history endpoints ──────────────────────────────────────────────────────


@app.get("/api/conversations")
async def list_conversations():
    return {"conversations": await asyncio.to_thread(db_list_conversations)}


@app.get("/api/conversations/{conv_id}")
async def get_conversation(conv_id: str):
    """A saved chat, charts included: each is the `iframe_url` it was rendered from, which
    the client renders as it is."""
    conversation = await asyncio.to_thread(db_get_conversation, conv_id)
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation


@app.patch("/api/conversations/{conv_id}")
async def rename_conversation(conv_id: str, request: RenameRequest):
    if not await asyncio.to_thread(db_rename_conversation, conv_id, request.title):
        raise HTTPException(status_code=404, detail="Conversation not found")
    return {"status": "ok"}


@app.delete("/api/conversations/{conv_id}")
async def delete_conversation(conv_id: str):
    if not await asyncio.to_thread(db_delete_conversation, conv_id):
        raise HTTPException(status_code=404, detail="Conversation not found")
    forget_conversation(conv_id)
    return {"status": "deleted"}
