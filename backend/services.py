import asyncio
import base64
import os
import re
import uuid
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx

from . import config


TEXT_SUFFIXES = {
    ".txt", ".md", ".json", ".csv", ".py", ".js", ".jsx", ".ts", ".tsx",
    ".html", ".css", ".yaml", ".yml", ".xml", ".sql", ".sh", ".log",
}


def safe_name(name, fallback="file.txt"):
    name = Path(name or fallback).name
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("._")
    return (name or fallback)[:120]


def extract_text(path, name, mime_type):
    """Extract text where possible; binary/OCR files are marked for later processing."""
    path = Path(path)
    suffix = path.suffix.lower()
    try:
        if suffix in TEXT_SUFFIXES or mime_type.startswith("text/"):
            return path.read_text(encoding="utf-8", errors="replace")[: config.MAX_TEXT_CHARS], False
        if suffix == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(str(path))
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
            if not text.strip():
                return "", True
            return text[: config.MAX_TEXT_CHARS], False
        if suffix == ".docx":
            from docx import Document

            document = Document(str(path))
            text = "\n".join(paragraph.text for paragraph in document.paragraphs)
            return text[: config.MAX_TEXT_CHARS], False
        if suffix == ".xlsx":
            from openpyxl import load_workbook

            workbook = load_workbook(str(path), read_only=True, data_only=True)
            lines = []
            for sheet in workbook.worksheets:
                lines.append(f"# {sheet.title}")
                for row in sheet.iter_rows(values_only=True):
                    lines.append("\t".join("" if value is None else str(value) for value in row))
            return "\n".join(lines)[: config.MAX_TEXT_CHARS], False
        if suffix == ".pptx":
            from pptx import Presentation

            presentation = Presentation(str(path))
            lines = []
            for slide in presentation.slides:
                for shape in slide.shapes:
                    if hasattr(shape, "text"):
                        lines.append(shape.text)
            return "\n".join(lines)[: config.MAX_TEXT_CHARS], False
        if mime_type.startswith("image/"):
            return "", False
    except Exception:
        return "", True
    return "", True


def image_base64(path):
    return base64.b64encode(Path(path).read_bytes()).decode("ascii")


async def ollama_chat(messages, max_tokens=1200):
    payload = {
        "model": config.OLLAMA_MODEL,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0.3, "num_predict": max_tokens},
    }
    timeout = httpx.Timeout(config.REQUEST_TIMEOUT_SECONDS, connect=10)
    async with httpx.AsyncClient(timeout=timeout) as client:
        response = await client.post(f"{config.OLLAMA_BASE_URL}/api/chat", json=payload)
        response.raise_for_status()
        data = response.json()
    content = data.get("message", {}).get("content", "").strip()
    if not content:
        raise RuntimeError("Ollama returned an empty response")
    return content


async def generate_title(text):
    fallback = re.sub(r"\s+", " ", text).strip()
    fallback = fallback[:42] + ("…" if len(fallback) > 42 else "") or "New chat"
    if os.getenv("LUMINA_AUTO_TITLES", "true").lower() not in {"1", "true", "yes"}:
        return fallback
    try:
        title = await ollama_chat(
            [
                {
                    "role": "user",
                    "content": f"Write a concise 2-5 word title for this chat. Reply with only the title: {fallback}",
                }
            ],
            max_tokens=30,
        )
        title = re.sub(r"\s+", " ", title).strip().strip('"\'')[:60]
        return title or fallback
    except Exception:
        return fallback


async def generate_fal_image(prompt):
    if not config.FAL_KEY:
        raise RuntimeError("FAL_KEY is not configured on the VPS")
    headers = {"Authorization": f"Key {config.FAL_KEY}", "Accept": "application/json"}
    payload = {
        "prompt": prompt,
        "num_inference_steps": 4,
        "image_size": "square",
        "num_images": 1,
        "enable_safety_checker": True,
        "output_format": "png",
    }
    timeout = httpx.Timeout(60, connect=10)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        submitted = await client.post(
            "https://queue.fal.run/fal-ai/flux-2/klein/4b",
            headers=headers,
            json=payload,
        )
        submitted.raise_for_status()
        queue = submitted.json()
        result_url = queue.get("response_url")
        status_url = queue.get("status_url")
        if not result_url or not status_url:
            raise RuntimeError("fal did not return queue URLs")
        for _ in range(180):
            status_response = await client.get(status_url, headers=headers)
            status_response.raise_for_status()
            status = status_response.json().get("status")
            if status == "COMPLETED":
                break
            if status in {"FAILED", "CANCELLED"}:
                raise RuntimeError(f"fal image generation failed: {status}")
            await asyncio.sleep(1)
        else:
            raise TimeoutError("fal image generation timed out")
        result_response = await client.get(result_url, headers=headers)
        result_response.raise_for_status()
        images = result_response.json().get("images", [])
    if not images or not images[0].get("url"):
        raise RuntimeError("fal returned no image")
    return images[0]["url"]


async def generate_bfl_image(prompt):
    if not config.BFL_KEY:
        raise RuntimeError("BFL_KEY is not configured on the VPS")
    headers = {"x-key": config.BFL_KEY, "accept": "application/json"}
    timeout = httpx.Timeout(60, connect=10)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        submitted = await client.post(
            "https://api.bfl.ai/v1/flux-2-klein-4b",
            headers=headers,
            json={"prompt": prompt, "width": 1024, "height": 1024, "output_format": "png"},
        )
        submitted.raise_for_status()
        polling_url = submitted.json().get("polling_url")
        if not polling_url:
            raise RuntimeError("BFL did not return a polling URL")
        for _ in range(180):
            result_response = await client.get(polling_url, headers=headers)
            result_response.raise_for_status()
            result = result_response.json()
            status = result.get("status")
            if status == "Ready":
                sample = result.get("result", {}).get("sample")
                if sample:
                    return sample
                raise RuntimeError("BFL returned no image URL")
            if status in {"Error", "Failed"}:
                raise RuntimeError(f"BFL generation failed: {status}")
            await asyncio.sleep(1)
        raise TimeoutError("BFL image generation timed out")


async def generate_image(prompt):
    if config.IMAGE_PROVIDER == "bfl":
        return await generate_bfl_image(prompt)
    return await generate_fal_image(prompt)


def _allowed_image_url(url):
    parsed = urlparse(url)
    hostname = (parsed.hostname or "").lower()
    allowed_host = (
        hostname == "fal.media"
        or hostname.endswith(".fal.media")
        or hostname == "bfl.ai"
        or hostname.endswith(".bfl.ai")
    )
    return parsed.scheme == "https" and bool(allowed_host)


async def download_generated_image(url):
    if not _allowed_image_url(url):
        raise RuntimeError("Refusing to download an image from an unexpected host")
    timeout = httpx.Timeout(90, connect=15)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        current_url = url
        for _ in range(4):
            response = await client.get(current_url)
            if response.is_redirect:
                next_url = urljoin(current_url, response.headers["location"])
                if not _allowed_image_url(next_url):
                    raise RuntimeError("Refusing an image redirect to an unexpected host")
                current_url = next_url
                continue
            response.raise_for_status()
            content = response.content
            content_type = response.headers.get("content-type", "image/png").lower()
            break
        else:
            raise RuntimeError("Too many image download redirects")
    if len(content) > 25 * 1024 * 1024:
        raise RuntimeError("Generated image is too large")
    if not content_type.startswith("image/"):
        raise RuntimeError("The image provider returned a non-image response")
    extension = ".jpg" if "jpeg" in content_type or "jpg" in content_type else ".png"
    filename = f"{uuid.uuid4().hex}{extension}"
    path = config.GENERATED_DIR / filename
    path.write_bytes(content)
    return f"/api/generated/{filename}", path


def run_python_file(session_id, file_name):
    # Import lazily so chat and image helpers remain independent of the runner.
    from . import sandbox

    return sandbox.run_python_files(db_workspace_files(session_id), file_name)


def db_workspace_files(session_id):
    # Imported lazily to keep service helpers independent of route handlers.
    from . import db

    return db.workspace_files(session_id)
