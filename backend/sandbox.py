"""Fail-closed Python execution for Lumina coding workspaces.

The runner uses Linux user, mount, and network namespaces plus a private chroot.
It does not fall back to executing code directly on the host. The Python runtime
is a copy containing the standard library, not the application's site-packages.
"""

import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import sysconfig
import tempfile
import threading

from . import config


RUNTIME_VERSION = 1
RUNTIME_DIR = config.DATA_DIR / ".python-sandbox-runtime"
RUNTIME_LOCK = threading.Lock()
MAX_FILES = 50
MAX_FILE_BYTES = 1024 * 1024
MAX_TOTAL_BYTES = 8 * 1024 * 1024
RUN_TIMEOUT_SECONDS = int(os.getenv("PYTHON_RUN_TIMEOUT_SECONDS", "15"))
_SAFE_NAME = re.compile(r"^[A-Za-z0-9_.-]+$")


def _copy_file(source, root):
    # Preserve the absolute path inside the chroot, but copy symlink targets as
    # regular files so a symlink can never point back to the host filesystem.
    source = Path(os.path.abspath(os.fspath(source)))
    if not source.is_file():
        return
    destination = root / str(source).lstrip("/")
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination, follow_symlinks=True)
    shutil.copystat(source, destination, follow_symlinks=True)


def _dependency_paths(binary):
    try:
        result = subprocess.run(
            ["ldd", str(binary)], capture_output=True, text=True, timeout=10
        )
    except (OSError, subprocess.SubprocessError):
        return set()
    paths = set()
    for line in result.stdout.splitlines():
        tokens = line.replace("=>", " ").split()
        for token in tokens:
            if token.startswith("/") and not token.startswith("("):
                paths.add(token)
    return paths


def _build_runtime(destination):
    python = Path(os.path.realpath(sys.executable))
    stdlib = Path(os.path.realpath(sysconfig.get_path("stdlib")))
    if not python.is_file() or not stdlib.is_dir():
        raise RuntimeError("Python runtime could not be found")

    _copy_file(python, destination)
    stdlib_destination = destination / str(stdlib).lstrip("/")
    shutil.copytree(
        stdlib,
        stdlib_destination,
        dirs_exist_ok=True,
        symlinks=False,
        ignore=shutil.ignore_patterns(
            "site-packages", "__pycache__", "test", "tests", "idlelib", "tkinter", "ensurepip"
        ),
    )

    # Copy the dynamic loader and every shared library needed by the copied
    # interpreter and standard-library extension modules.
    libraries = _dependency_paths(python)
    for extension in stdlib_destination.rglob("*.so"):
        libraries.update(_dependency_paths(extension))
    for library in libraries:
        _copy_file(library, destination)

    for directory in ("workspace", "tmp", "dev", "proc", "sys", "etc"):
        (destination / directory).mkdir(parents=True, exist_ok=True)
    marker = {
        "version": RUNTIME_VERSION,
        "python": str(python),
        "stdlib": str(stdlib),
        "pythonVersion": sys.version.split()[0],
    }
    (destination / ".runtime.json").write_text(json.dumps(marker), encoding="utf-8")
    return marker


def _runtime_marker():
    try:
        return json.loads((RUNTIME_DIR / ".runtime.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _ensure_runtime():
    expected = {
        "version": RUNTIME_VERSION,
        "python": str(Path(os.path.realpath(sys.executable))),
        "stdlib": str(Path(os.path.realpath(sysconfig.get_path("stdlib")))),
        "pythonVersion": sys.version.split()[0],
    }
    with RUNTIME_LOCK:
        if _runtime_marker() == expected and RUNTIME_DIR.is_dir():
            return RUNTIME_DIR, expected["python"]
        temporary = Path(tempfile.mkdtemp(prefix=".sandbox-build-", dir=config.DATA_DIR))
        try:
            marker = _build_runtime(temporary)
            if marker != expected:
                raise RuntimeError("Python runtime changed while it was being prepared")
            if RUNTIME_DIR.exists():
                shutil.rmtree(RUNTIME_DIR)
            temporary.rename(RUNTIME_DIR)
        except Exception:
            shutil.rmtree(temporary, ignore_errors=True)
            raise
        return RUNTIME_DIR, expected["python"]


def _safe_workspace_name(name):
    if not isinstance(name, str) or not _SAFE_NAME.fullmatch(name) or name in {".", ".."}:
        return None
    return name


def _read_output(stream):
    stream.seek(0)
    return stream.read(12000).decode("utf-8", errors="replace")


def _execute(runtime, staging, selected_name, python):
    unshare = shutil.which("unshare")
    helper = Path(__file__).with_name("sandbox_helper.py")
    if not unshare or not helper.is_file():
        return {
            "output": "Python execution is disabled because Linux namespace isolation is unavailable.",
            "exitCode": 1,
            "sandbox": False,
        }
    command = [
        unshare,
        "--user",
        "--map-root-user",
        "--mount",
        "--net",
        "--pid",
        "--kill-child",
        sys.executable,
        str(helper),
        str(runtime),
        str(staging),
        selected_name,
        python,
    ]
    try:
        with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
            process = subprocess.Popen(
                command,
                stdin=subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                start_new_session=True,
            )
            try:
                return_code = process.wait(timeout=RUN_TIMEOUT_SECONDS)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
                return {
                    "output": f"Python execution timed out after {RUN_TIMEOUT_SECONDS} seconds.",
                    "exitCode": 124,
                    "sandbox": True,
                }
            output = (_read_output(stdout) + _read_output(stderr)).strip()
            return {
                "output": (output or "Python process completed without output.")[:12000],
                "exitCode": return_code,
                "sandbox": True,
            }
    except Exception as error:
        return {"output": f"Could not start the isolated Python runner: {error}", "exitCode": 1, "sandbox": False}


def run_python_files(files, file_name):
    selected = next((file for file in files if file["name"] == file_name), None)
    if not selected:
        return {"output": "File not found in this workspace.", "exitCode": 1, "sandbox": False}
    if not file_name.lower().endswith(".py"):
        return {
            "output": "Only Python (.py) files can be executed by this runner.",
            "exitCode": 1,
            "sandbox": False,
        }
    if os.name != "posix" or not shutil.which("unshare"):
        return {
            "output": "Python execution is disabled because Linux namespace isolation is unavailable.",
            "exitCode": 1,
            "sandbox": False,
        }
    if len(files) > MAX_FILES:
        return {"output": "This workspace has too many files to run safely.", "exitCode": 1, "sandbox": False}

    staging = Path(tempfile.mkdtemp(prefix=".python-run-", dir=config.WORKSPACES_DIR))
    total_bytes = 0
    used_names = set()
    try:
        for file in files:
            name = _safe_workspace_name(file["name"])
            if not name or name in used_names:
                return {"output": "The workspace contains an unsafe or duplicate filename.", "exitCode": 1, "sandbox": False}
            content = file["content"].encode("utf-8")
            total_bytes += len(content)
            if len(content) > MAX_FILE_BYTES or total_bytes > MAX_TOTAL_BYTES:
                return {"output": "The workspace exceeds the safe execution size limit.", "exitCode": 1, "sandbox": False}
            (staging / name).write_bytes(content)
            used_names.add(name)
        runtime, python = _ensure_runtime()
        return _execute(runtime, staging, selected["name"], python)
    except Exception as error:
        return {"output": f"Could not prepare the isolated Python runner: {error}", "exitCode": 1, "sandbox": False}
    finally:
        shutil.rmtree(staging, ignore_errors=True)
