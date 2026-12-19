import asyncio
import secrets
import shutil
import time
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config, db, services


app = FastAPI(title="Lumina API")
DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
TASKS = {}
AUTH_COOKIE_NAME = "lumina_session"
PUBLIC_API_PATHS = {"/api/health", "/api/auth/login", "/api/auth/logout"}


class LoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=1000)


class SessionCreate(BaseModel):
    type: str = "chat"


class MessageCreate(BaseModel):
    content: str = ""
    attachmentIds: List[str] = []
    model: str = "qwen"


class MemoryCreate(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    attachmentId: Optional[str] = None


class SettingsUpdate(BaseModel):
    personalization: bool


class WorkspaceFileUpdate(BaseModel):
    content: str


class WorkspaceFileCreate(BaseModel):
    name: Optional[str] = None


class WorkspaceRun(BaseModel):
    fileName: str


def require_session(session_id):
    session = db.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


def require_personalization():
    if not db.get_setting("personalization", False):
        raise HTTPException(status_code=403, detail="Turn on opt-in shared memory first")


def bootstrap_data():
    sessions = db.list_sessions()
    if not sessions:
        sessions = [db.create_session("chat")]
    active_id = db.get_setting("activeSessionId", "")
    if active_id not in {session["id"] for session in sessions}:
        active_id = sessions[0]["id"]
    return {
        "sessions": sessions,
        "attachments": db.list_attachments(),
        "memories": db.list_memories(),
        "personalization": db.get_setting("personalization", False),
        "activeSessionId": active_id,
    }


@app.on_event("startup")
def startup():
    db.init_db()


@app.on_event("shutdown")
async def shutdown():
    for task in list(TASKS.values()):
        task.cancel()


@app.middleware("http")
async def authenticate_api(request: Request, call_next):
    path = request.url.path
    if (
        config.LUMINA_PASSWORD
        and path.startswith("/api/")
        and path not in PUBLIC_API_PATHS
    ):
        token = request.cookies.get(AUTH_COOKIE_NAME)
        if not db.validate_auth_session(token):
            return JSONResponse(status_code=401, content={"detail": "Authentication required"})
    return await call_next(request)


@app.post("/api/auth/login")
def login(payload: LoginRequest, response: Response):
    if not config.LUMINA_PASSWORD:
        raise HTTPException(status_code=503, detail="VPS password authentication is not configured")
    if not secrets.compare_digest(payload.password, config.LUMINA_PASSWORD):
        raise HTTPException(status_code=401, detail="Incorrect password")
    token = secrets.token_urlsafe(32)
    max_age = config.AUTH_SESSION_HOURS * 3600
    db.create_auth_session(token, time.time() + max_age)
    response.set_cookie(
        AUTH_COOKIE_NAME,
        token,
        max_age=max_age,
        httponly=True,
        secure=config.AUTH_COOKIE_SECURE,
        samesite="lax",
        path="/",
    )
    return {"ok": True}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    db.delete_auth_session(request.cookies.get(AUTH_COOKIE_NAME))
    response.delete_cookie(AUTH_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "live": True,
        "ollamaModel": config.OLLAMA_MODEL,
        "imageProvider": config.IMAGE_PROVIDER,
        "imageProviderConfigured": bool(config.FAL_KEY or config.BFL_KEY),
        "authRequired": bool(config.LUMINA_PASSWORD),
        "pythonSandboxAvailable": shutil.which("unshare") is not None and shutil.which("mount") is not None,
    }


@app.get("/api/bootstrap")
def bootstrap():
    return bootstrap_data()


@app.get("/api/sessions")
def list_sessions():
    return db.list_sessions()


@app.post("/api/sessions")
def create_session(payload: SessionCreate):
    if payload.type not in {"chat", "coding"}:
        raise HTTPException(status_code=422, detail="Invalid session type")
    return db.create_session(payload.type)


@app.get("/api/sessions/{session_id}")
def get_session(session_id: str):
    return require_session(session_id)


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str):
    require_session(session_id)
    task = TASKS.pop(session_id, None)
    if task:
        task.cancel()
    db.delete_session(session_id)
    workspace_dir = (config.WORKSPACES_DIR / session_id).resolve()
    if config.WORKSPACES_DIR.resolve() in workspace_dir.parents:
        shutil.rmtree(workspace_dir, ignore_errors=True)
    return {"ok": True}


@app.post("/api/sessions/{session_id}/read")
def read_session(session_id: str):
    session = require_session(session_id)
    db.set_session_notification(session_id, False)
    db.set_setting("activeSessionId", session_id)
    return session


@app.post("/api/sessions/{session_id}/messages")
async def create_message(session_id: str, payload: MessageCreate):
    session = require_session(session_id)
    if session["pending"]:
        raise HTTPException(status_code=409, detail="This session is already thinking")
    if payload.model not in {"qwen", "flux"}:
        raise HTTPException(status_code=422, detail="Unknown model")
    content = payload.content.strip()
    if not content and not payload.attachmentIds:
        raise HTTPException(status_code=422, detail="Message or attachment is required")
    for attachment_id in payload.attachmentIds:
        if not db.get_attachment(attachment_id):
            raise HTTPException(status_code=404, detail="Attachment not found")
    db.add_message(
        session_id,
        "user",
        content or f"Shared {len(payload.attachmentIds)} attachment(s).",
        payload.attachmentIds,
    )
    db.set_session_pending(session_id, True)
    db.set_session_notification(session_id, False)
    db.set_setting("activeSessionId", session_id)
    task = asyncio.create_task(process_response(session_id, payload.model))
    TASKS[session_id] = task

    def clear_task(completed_task):
        if TASKS.get(session_id) is completed_task:
            TASKS.pop(session_id, None)

    task.add_done_callback(clear_task)
    return db.get_session(session_id)


@app.post("/api/sessions/{session_id}/stop")
async def stop_response(session_id: str):
    session = require_session(session_id)
    if not session["pending"]:
        return session
    task = TASKS.pop(session_id, None)
    if task:
        task.cancel()
    db.set_session_pending(session_id, False)
    db.add_message(session_id, "assistant", "Response stopped.")
    db.set_session_notification(session_id, False)
    return db.get_session(session_id)


@app.post("/api/sessions/{session_id}/workspace/files")
def add_workspace_file(session_id: str, payload: WorkspaceFileCreate):
    session = require_session(session_id)
    if session["type"] != "coding":
        raise HTTPException(status_code=400, detail="Not a coding session")
    name = services.safe_name(payload.name or f"untitled-{len(session['workspace']['files']) + 1}.txt")
    if any(file["name"] == name for file in session["workspace"]["files"]):
        raise HTTPException(status_code=409, detail="A file with this name already exists")
    db.add_workspace_file(session_id, name, "")
    return db.get_session(session_id)


@app.patch("/api/sessions/{session_id}/workspace/files/{file_name}")
def update_workspace_file(session_id: str, file_name: str, payload: WorkspaceFileUpdate):
    session = require_session(session_id)
    if session["type"] != "coding":
        raise HTTPException(status_code=400, detail="Not a coding session")
    name = services.safe_name(file_name)
    if not any(file["name"] == name for file in session["workspace"]["files"]):
        raise HTTPException(status_code=404, detail="Workspace file not found")
    db.update_workspace_file(session_id, name, payload.content)
    return db.get_session(session_id)


@app.post("/api/sessions/{session_id}/workspace/run")
async def run_workspace(session_id: str, payload: WorkspaceRun):
    session = require_session(session_id)
    if session["type"] != "coding":
        raise HTTPException(status_code=400, detail="Not a coding session")
    result = await asyncio.to_thread(services.run_python_file, session_id, payload.fileName)
    return result


@app.get("/api/attachments")
def list_attachments():
    return db.list_attachments()


@app.post("/api/attachments")
async def upload_attachments(sessionId: str = Form(...), files: List[UploadFile] = File(...)):
    require_session(sessionId)
    created = []
    for file in files:
        destination = None
        try:
            name = services.safe_name(file.filename)
            data = await file.read(config.MAX_UPLOAD_BYTES + 1)
            if len(data) > config.MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail=f"{name} exceeds the upload limit")
            if not data:
                raise HTTPException(status_code=422, detail=f"{name} is empty")
            mime_type = file.content_type or "application/octet-stream"
            destination = config.ATTACHMENTS_DIR / f"{uuid.uuid4().hex}{Path(name).suffix}"
            destination.write_bytes(data)
            text, needs_extraction = services.extract_text(destination, name, mime_type)
            created.append(
                db.create_attachment(
                    sessionId,
                    name,
                    len(data),
                    mime_type,
                    destination,
                    text=text if text and not needs_extraction else None,
                    extracted_text=text or None,
                    needs_extraction=needs_extraction,
                )
            )
        except Exception:
            if destination:
                destination.unlink(missing_ok=True)
            raise
    return created


@app.get("/api/attachments/{attachment_id}/content")
def attachment_content(attachment_id: str):
    row = db.get_attachment(attachment_id)
    if not row or not row["file_path"]:
        raise HTTPException(status_code=404, detail="Attachment not found")
    path = Path(row["file_path"]).resolve()
    if config.ATTACHMENTS_DIR.resolve() not in path.parents:
        raise HTTPException(status_code=404, detail="Attachment not found")
    return FileResponse(path, media_type=row["type"])


@app.delete("/api/attachments/{attachment_id}")
def delete_attachment(attachment_id: str):
    row = db.delete_attachment(attachment_id)
    if not row:
        raise HTTPException(status_code=404, detail="Attachment not found")
    if row["file_path"]:
        path = Path(row["file_path"]).resolve()
        if config.ATTACHMENTS_DIR.resolve() in path.parents:
            path.unlink(missing_ok=True)
    # db.delete_attachment also removes memories linked to this attachment.
    return {"ok": True}


@app.get("/api/generated/{filename}")
def generated_content(filename: str):
    path = config.GENERATED_DIR / services.safe_name(filename, "image.png")
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Generated image not found")
    media_type = "image/jpeg" if path.suffix.lower() in {".jpg", ".jpeg"} else "image/png"
    return FileResponse(path, media_type=media_type)


@app.get("/api/memories")
def list_memories():
    return db.list_memories()


@app.post("/api/memories")
def create_memory(payload: MemoryCreate):
    require_personalization()
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Memory cannot be empty")
    if payload.attachmentId and not db.get_attachment(payload.attachmentId):
        raise HTTPException(status_code=404, detail="Attachment not found")
    return db.create_memory(text, payload.attachmentId)


@app.delete("/api/memories/{memory_id}")
def delete_memory(memory_id: str):
    db.delete_memory(memory_id)
    return {"ok": True}


@app.get("/api/settings")
def get_settings():
    return {"personalization": db.get_setting("personalization", False)}


@app.patch("/api/settings")
def update_settings(payload: SettingsUpdate):
    db.set_setting("personalization", payload.personalization)
    return {"personalization": payload.personalization}


async def process_response(session_id, model):
    try:
        session = require_session(session_id)
        user_messages = [message for message in session["messages"] if message["role"] == "user"]
        is_first_message = len(user_messages) == 1
        last_user = user_messages[-1] if user_messages else None
        if model == "flux":
            prompt = (last_user or {}).get("content", "").strip()
            if not prompt:
                raise RuntimeError("Describe the image you want to create")
            remote_url = await services.generate_image(prompt)
            public_url, _ = await services.download_generated_image(remote_url)
            db.add_message(session_id, "assistant", "", image=True, image_url=public_url)
        else:
            messages = build_ollama_messages(session)
            content = await services.ollama_chat(messages)
            db.add_message(session_id, "assistant", content)
        if is_first_message and last_user:
            title = await services.generate_title(last_user.get("content", ""))
            db.update_session_title(session_id, title)
    except asyncio.CancelledError:
        return
    except Exception as error:
        if db.get_session(session_id):
            db.add_message(session_id, "assistant", f"Backend error: {error}")
    finally:
        if db.get_session(session_id):
            db.set_session_pending(session_id, False)
            active_id = db.get_setting("activeSessionId", "")
            db.set_session_notification(session_id, active_id != session_id)


def build_ollama_messages(session):
    system_parts = [
        "You are Lumina, a helpful coding and general assistant. Be concise and practical.",
        "Use only explicitly approved saved memories when relevant. Do not claim to learn or fine-tune from chats.",
    ]
    if db.get_setting("personalization", False):
        memories = db.list_memories()
        if memories:
            system_parts.append("Approved memory:\n" + "\n".join(f"- {item['text']}" for item in memories))
    if session["type"] == "coding":
        files = session.get("workspace", {}).get("files", [])
        if files:
            system_parts.append(
                "Workspace files:\n"
                + "\n\n".join(f"### {file['name']}\n{file['content'][:6000]}" for file in files)
            )
    attachments = [db.get_attachment(item) for item in session["messages"][-1].get("attachments", [])] if session["messages"] else []
    attachments = [item for item in attachments if item]
    document_parts = []
    image_paths = []
    for attachment in attachments:
        text = attachment.get("extracted_text") or attachment.get("text")
        if text:
            document_parts.append(f"### {attachment['name']}\n{text[:6000]}")
        if attachment["type"].startswith("image/") and attachment.get("file_path"):
            image_paths.append(attachment["file_path"])
    if document_parts:
        system_parts.append("Attached documents:\n" + "\n\n".join(document_parts))
    history = []
    for message in session["messages"]:
        if message["role"] in {"user", "assistant"} and message.get("content"):
            history.append({"role": message["role"], "content": message["content"]})
    if image_paths:
        for message in reversed(history):
            if message["role"] == "user":
                message["images"] = [services.image_base64(path) for path in image_paths]
                break
    return [{"role": "system", "content": "\n\n".join(system_parts)}] + history


if (DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=DIST_DIR / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found")
    if not (DIST_DIR / "index.html").exists():
        raise HTTPException(status_code=404, detail="Frontend build not found; run npm run build")
    candidate = (DIST_DIR / full_path).resolve()
    if candidate.is_file() and DIST_DIR.resolve() in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(DIST_DIR / "index.html")
