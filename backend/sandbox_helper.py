"""Trusted, short-lived helper for the Linux Python sandbox.

This program runs before chroot and is not executed inside the sandbox. It only
copies files from a staging directory created by the backend, mounts private
tmpfs directories, and then execs the copied Python interpreter.
"""

import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys


def _limit(name, value):
    try:
        resource.setrlimit(getattr(resource, name), (value, value))
    except (AttributeError, OSError, ValueError):
        pass


def _mount_command(arguments):
    mount = shutil.which("mount")
    if not mount:
        raise RuntimeError("The mount utility is required for Python isolation")
    result = subprocess.run(
        [mount, *arguments],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=10,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "Could not create the private sandbox mount")


def _make_runtime_read_only(runtime):
    # A private bind mount lets the runtime stay available while preventing
    # sandboxed code from modifying the cached interpreter or standard library.
    _mount_command(["--bind", str(runtime), str(runtime)])
    _mount_command(["-o", "remount,bind,ro", str(runtime)])


def _private_tmpfs(path, size):
    path.mkdir(parents=True, exist_ok=True)
    _mount_command(["-t", "tmpfs", "-o", f"size={size},mode=0700", "tmpfs", str(path)])


def main():
    if len(sys.argv) != 5:
        raise RuntimeError("Invalid sandbox helper arguments")
    runtime = Path(sys.argv[1]).resolve()
    staging = Path(sys.argv[2]).resolve()
    selected_name = sys.argv[3]
    python = sys.argv[4]
    if Path(selected_name).name != selected_name or selected_name in {"", ".", ".."}:
        raise RuntimeError("Invalid workspace filename")

    # The outer process-group timeout handles CPU-bound infinite loops.
    _limit("RLIMIT_AS", 512 * 1024 * 1024)
    _limit("RLIMIT_FSIZE", 5 * 1024 * 1024)
    _limit("RLIMIT_NOFILE", 64)
    _limit("RLIMIT_NPROC", 32)
    _limit("RLIMIT_CORE", 0)

    _make_runtime_read_only(runtime)
    workspace = runtime / "workspace"
    temporary = runtime / "tmp"
    _private_tmpfs(workspace, 16 * 1024 * 1024)
    _private_tmpfs(temporary, 16 * 1024 * 1024)
    for source in staging.iterdir():
        if source.is_file() and not source.is_symlink():
            shutil.copyfile(source, workspace / source.name)

    # Do not retain a working directory or open descriptor outside the new root.
    os.chdir(str(runtime))
    os.chroot(str(runtime))
    os.chdir("/")
    os.chdir("/workspace")
    try:
        os.close_range(3, 2**31 - 1)
    except (AttributeError, OSError):
        os.closerange(3, 1024)

    python_home = str(Path(python).parent.parent)
    library_directories = {
        "/usr/local/lib", "/usr/local/lib64", "/usr/lib", "/usr/lib64",
        "/lib", "/lib64", "/usr/lib/x86_64-linux-gnu", "/lib/x86_64-linux-gnu",
    }
    for path in runtime.rglob("*"):
        if path.is_file() and ".so" in path.name:
            try:
                library_directories.add("/" + str(path.parent.relative_to(runtime)))
            except ValueError:
                pass
    environment = {
        "PATH": "/usr/bin:/bin",
        "HOME": "/workspace",
        "TMPDIR": "/tmp",
        "PYTHONHOME": python_home,
        "LD_LIBRARY_PATH": ":".join(sorted(library_directories)),
        "PYTHONNOUSERSITE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "LC_ALL": "C.UTF-8",
    }
    os.execve(python, [python, "-S", "-B", f"/workspace/{selected_name}"], environment)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Sandbox setup failed: {error}", file=sys.stderr)
        os._exit(126)
