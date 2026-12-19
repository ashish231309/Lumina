import hashlib
import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager

from .config import DB_PATH


DB_LOCK = threading.RLock()


@contextmanager
def connection():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with DB_LOCK, connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                type TEXT NOT NULL,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL,
                pending INTEGER NOT NULL DEFAULT 0,
                notification INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                attachments TEXT NOT NULL DEFAULT '[]',
                image INTEGER NOT NULL DEFAULT 0,
                image_url TEXT,
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS attachments (
                id TEXT PRIMARY KEY,
                session_id TEXT,
                name TEXT NOT NULL,
                size INTEGER NOT NULL,
                type TEXT NOT NULL,
                file_path TEXT,
                text TEXT,
                extracted_text TEXT,
                needs_extraction INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                attachment_id TEXT,
                created_at REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workspace_files (
                session_id TEXT NOT NULL,
                name TEXT NOT NULL,
                content TEXT NOT NULL,
                PRIMARY KEY (session_id, name)
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                expires_at REAL NOT NULL
            );
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('personalization', 'false')"
        )
        # A server restart cannot resume an in-flight asyncio task.
        conn.execute(
            "UPDATE sessions SET pending = 0, notification = 1 WHERE pending = 1"
        )
        conn.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (time.time(),))


def new_id(prefix="id"):
    return f"{prefix}-{uuid.uuid4().hex}"


def query(sql, params=()):
    with DB_LOCK, connection() as conn:
        return [dict(row) for row in conn.execute(sql, params).fetchall()]


def execute(sql, params=()):
    with DB_LOCK, connection() as conn:
        cursor = conn.execute(sql, params)
        return cursor.rowcount


def get_setting(key, default=False):
    rows = query("SELECT value FROM settings WHERE key = ?", (key,))
    if not rows:
        return default
    value = rows[0]["value"]
    if isinstance(default, bool):
        return value.lower() == "true"
    return value


def set_setting(key, value):
    if isinstance(value, bool):
        value = "true" if value else "false"
    execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


def message_dict(row):
    result = {
        "id": row["id"],
        "role": row["role"],
        "content": row["content"],
        "attachments": json.loads(row["attachments"] or "[]"),
        "image": bool(row["image"]),
        "createdAt": row["created_at"],
    }
    if row["image_url"]:
        result["imageUrl"] = row["image_url"]
    return result


def attachment_dict(row):
    result = {
        "id": row["id"],
        "sessionId": row["session_id"],
        "name": row["name"],
        "size": row["size"],
        "type": row["type"],
        "createdAt": row["created_at"],
        "needsExtraction": bool(row["needs_extraction"]),
    }
    if row["text"] is not None:
        result["text"] = row["text"]
    if row["extracted_text"]:
        result["extractedText"] = row["extracted_text"]
    if row["file_path"] and row["type"].startswith("image/"):
        result["dataUrl"] = f"/api/attachments/{row['id']}/content"
    return result


def memory_dict(row):
    result = {
        "id": row["id"],
        "text": row["text"],
        "createdAt": row["created_at"],
    }
    if row["attachment_id"]:
        result["attachmentId"] = row["attachment_id"]
    return result


def workspace_files(session_id):
    rows = query(
        "SELECT name, content FROM workspace_files WHERE session_id = ? ORDER BY name",
        (session_id,),
    )
    return [{"name": row["name"], "content": row["content"]} for row in rows]


def session_dict(row):
    messages = query(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, id",
        (row["id"],),
    )
    result = {
        "id": row["id"],
        "title": row["title"],
        "type": row["type"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "pending": bool(row["pending"]),
        "notification": bool(row["notification"]),
        "messages": [message_dict(message) for message in messages],
    }
    if row["type"] == "coding":
        result["workspace"] = {"files": workspace_files(row["id"])}
    return result


def get_session(session_id):
    rows = query("SELECT * FROM sessions WHERE id = ?", (session_id,))
    return session_dict(rows[0]) if rows else None


def list_sessions():
    rows = query("SELECT id FROM sessions ORDER BY updated_at DESC")
    return [get_session(row["id"]) for row in rows]


def create_session(session_type="chat"):
    session_id = new_id("session")
    now = time.time()
    title = "New coding workspace" if session_type == "coding" else "New chat"
    execute(
        "INSERT INTO sessions (id, title, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (session_id, title, session_type, now, now),
    )
    if session_type == "coding":
        add_workspace_file(
            session_id,
            "main.py",
            '# Start building in this workspace\n\ndef main():\n    print("Hello from your new workspace")\n\nif __name__ == "__main__":\n    main()',
        )
        add_workspace_file(
            session_id,
            "README.md",
            "# Coding workspace\n\nFiles in this workspace belong to this session.",
        )
    return get_session(session_id)


def delete_session(session_id):
    execute("DELETE FROM messages WHERE session_id = ?", (session_id,))
    execute("DELETE FROM workspace_files WHERE session_id = ?", (session_id,))
    execute("UPDATE attachments SET session_id = NULL WHERE session_id = ?", (session_id,))
    execute("DELETE FROM sessions WHERE id = ?", (session_id,))


def add_message(session_id, role, content, attachment_ids=None, image=False, image_url=None):
    message_id = new_id("message")
    created_at = time.time()
    execute(
        "INSERT INTO messages (id, session_id, role, content, attachments, image, image_url, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            message_id,
            session_id,
            role,
            content,
            json.dumps(attachment_ids or []),
            1 if image else 0,
            image_url,
            created_at,
        ),
    )
    execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (created_at, session_id))
    rows = query("SELECT * FROM messages WHERE id = ?", (message_id,))
    return message_dict(rows[0])


def set_session_pending(session_id, pending):
    execute(
        "UPDATE sessions SET pending = ?, updated_at = ? WHERE id = ?",
        (1 if pending else 0, time.time(), session_id),
    )


def set_session_notification(session_id, notification):
    execute("UPDATE sessions SET notification = ? WHERE id = ?", (1 if notification else 0, session_id))


def update_session_title(session_id, title):
    execute("UPDATE sessions SET title = ? WHERE id = ?", (title[:80], session_id))


def list_attachments():
    rows = query("SELECT * FROM attachments ORDER BY created_at DESC")
    return [attachment_dict(row) for row in rows]


def get_attachment(attachment_id):
    rows = query("SELECT * FROM attachments WHERE id = ?", (attachment_id,))
    return rows[0] if rows else None


def create_attachment(
    session_id,
    name,
    size,
    mime_type,
    file_path,
    text=None,
    extracted_text=None,
    needs_extraction=False,
):
    attachment_id = new_id("attachment")
    created_at = time.time()
    execute(
        "INSERT INTO attachments (id, session_id, name, size, type, file_path, text, extracted_text, needs_extraction, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            attachment_id,
            session_id,
            name,
            size,
            mime_type,
            str(file_path) if file_path else None,
            text,
            extracted_text,
            1 if needs_extraction else 0,
            created_at,
        ),
    )
    return attachment_dict(get_attachment(attachment_id))


def delete_attachment(attachment_id):
    row = get_attachment(attachment_id)
    if not row:
        return None
    execute("DELETE FROM memories WHERE attachment_id = ?", (attachment_id,))
    execute("DELETE FROM attachments WHERE id = ?", (attachment_id,))
    return row


def list_memories():
    rows = query("SELECT * FROM memories ORDER BY created_at DESC")
    return [memory_dict(row) for row in rows]


def create_memory(text, attachment_id=None):
    memory_id = new_id("memory")
    created_at = time.time()
    execute(
        "INSERT INTO memories (id, text, attachment_id, created_at) VALUES (?, ?, ?, ?)",
        (memory_id, text, attachment_id, created_at),
    )
    rows = query("SELECT * FROM memories WHERE id = ?", (memory_id,))
    return memory_dict(rows[0])


def delete_memory(memory_id):
    execute("DELETE FROM memories WHERE id = ?", (memory_id,))


def add_workspace_file(session_id, name, content=""):
    execute(
        "INSERT INTO workspace_files (session_id, name, content) VALUES (?, ?, ?)",
        (session_id, name, content),
    )
    execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (time.time(), session_id))


def update_workspace_file(session_id, name, content):
    execute(
        "UPDATE workspace_files SET content = ? WHERE session_id = ? AND name = ?",
        (content, session_id, name),
    )
    execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (time.time(), session_id))


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_auth_session(token, expires_at):
    execute(
        "INSERT INTO auth_sessions (token_hash, expires_at) VALUES (?, ?)",
        (_token_hash(token), expires_at),
    )


def validate_auth_session(token):
    if not token:
        return False
    rows = query("SELECT expires_at FROM auth_sessions WHERE token_hash = ?", (_token_hash(token),))
    if not rows:
        return False
    if rows[0]["expires_at"] <= time.time():
        delete_auth_session(token)
        return False
    return True


def delete_auth_session(token):
    if token:
        execute("DELETE FROM auth_sessions WHERE token_hash = ?", (_token_hash(token),))
