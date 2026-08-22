#!/usr/bin/env python3
"""Phase-1 spike for the per-project namespace jail (specs/project-sandbox).

Proves, on the host it runs on, that the four mechanisms the jail depends on
actually work without root and without an image:

  1. rootless user namespace   (the enabler for all the others)
  2. read-only host rootfs + read-write project dir (mount ns + pivot_root)
  3. private PID namespace, whose teardown reaps every descendant
  4. private network namespace, so `localhost:3000` is per project

Run:  ./scripts/project_jail_spike.py [--keep]
Exit: 0 when every check passes, 1 otherwise (per-check results are printed).

This is a diagnostic, not production code: the production supervisor is Rust
(`phoenix_core::project_sandbox`). Keeping the spike runnable means a future
reader can re-verify host support without reading the Rust.
"""

from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

UNSHARE_FLAGS = [
    "--user",
    "--map-root-user",
    "--mount",
    "--pid",
    "--net",
    "--uts",
    "--ipc",
    "--fork",
]

# Runs as pid 1 of the jail. Mount order matters: rbind the host rootfs, mark it
# rslave so nothing propagates back to the host, bind the project *before* the
# read-only remount, then pivot_root so no path outside the new root is even
# nameable.
SUPERVISOR = r"""
set -e
hostname {hostname}
mount --rbind / {newroot}
mount --make-rslave {newroot}
mount --bind {project} {newroot}{project}
mount -o remount,bind,ro {newroot}
mount -o remount,bind,rw {newroot}{project}
cd {newroot}
pivot_root . mnt
umount -l /mnt
mount -t proc proc /proc
ip link set lo up
cd {project}
echo ready
exec sleep {ttl}
"""


class Results:
    def __init__(self) -> None:
        self.rows: list[tuple[str, bool, str]] = []

    def check(self, name: str, ok: bool, detail: str = "") -> None:
        self.rows.append((name, ok, detail))
        print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))

    @property
    def ok(self) -> bool:
        return all(ok for _, ok, _ in self.rows)


def preflight(res: Results) -> bool:
    if sys.platform != "linux":
        res.check("platform is Linux", False, sys.platform)
        return False
    res.check("platform is Linux", True)

    for tool in ("unshare", "nsenter"):
        found = shutil.which(tool) is not None
        res.check(f"{tool} on PATH", found)
        if not found:
            return False

    max_userns = Path("/proc/sys/user/max_user_namespaces")
    limit = int(max_userns.read_text().strip()) if max_userns.exists() else 0
    res.check("unprivileged user namespaces enabled", limit > 0, f"max={limit}")
    return limit > 0


def jail_pid(outer: subprocess.Popen) -> int | None:
    """The inner pid-1 whose /proc/<pid>/ns/* we join.

    `unshare --fork` keeps the outer process in the *host* namespaces; only its
    child is inside. Joining the outer would silently give an unjailed process,
    so this resolves the child explicitly.
    """
    for _ in range(50):
        try:
            children = Path(f"/proc/{outer.pid}/task/{outer.pid}/children").read_text().split()
        except OSError:
            return None
        if children:
            return int(children[0])
        time.sleep(0.1)
    return None


def run_in_jail(pid: int, script: str, timeout: float = 20.0) -> subprocess.CompletedProcess:
    return subprocess.run(
        [
            "nsenter", "-t", str(pid),
            "-U", "-m", "-p", "-n", "-u", "-i",
            "--preserve-credentials",
            "bash", "-c", script,
        ],
        capture_output=True, text=True, timeout=timeout,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep", action="store_true", help="leave the scratch dir behind")
    args = parser.parse_args()

    res = Results()
    print("preflight:")
    if not preflight(res):
        print("\nhost cannot support the jail; tier would be `unavailable`")
        return 1

    root = Path(tempfile.mkdtemp(prefix="phoenix-jail-spike-"))
    project = root / "project"
    newroot = root / "newroot"
    project.mkdir()
    newroot.mkdir()
    escape_probe = root / "escape-probe"
    sup_script = root / "supervisor.sh"
    sup_script.write_text(
        SUPERVISOR.format(hostname="phoenix-jail-spike", newroot=newroot, project=project, ttl=120)
    )

    print("\njail:")
    outer = subprocess.Popen(
        ["unshare", *UNSHARE_FLAGS, "bash", str(sup_script)],
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True, text=True,
    )
    inner = None
    try:
        inner = jail_pid(outer)
        res.check("supervisor started", inner is not None)
        if inner is None:
            return 1
        time.sleep(0.5)

        pid_ns = os.readlink(f"/proc/{inner}/ns/pid")
        res.check(
            "jail namespaces differ from host",
            pid_ns != os.readlink("/proc/self/ns/pid")
            and os.readlink(f"/proc/{inner}/ns/net") != os.readlink("/proc/self/ns/net"),
        )

        got = run_in_jail(inner, "hostname")
        res.check("host process can join the jail", got.returncode == 0, got.stdout.strip() or got.stderr.strip())
        if got.returncode != 0:
            return 1
        res.check("UTS isolated (own hostname)", got.stdout.strip() == "phoenix-jail-spike")

        got = run_in_jail(inner, f"cd {project} && echo written > marker && cat marker")
        res.check("project dir is writable", got.stdout.strip() == "written")

        got = run_in_jail(inner, f"touch {escape_probe} 2>&1 || true")
        res.check(
            "cannot write outside the project",
            not escape_probe.exists(),
            got.stdout.strip().split(":")[-1].strip(),
        )

        got = run_in_jail(inner, "command -v python3 uv cargo node 2>/dev/null | head -4")
        tools = [t for t in got.stdout.split() if t]
        res.check("host toolchain visible without an image", bool(tools), ", ".join(tools[:3]))

        # A dev server bound in the jail must be reachable by a *later* jail
        # process (proving the netns persists across tool calls) and invisible
        # to the host (proving per-project localhost).
        run_in_jail(
            inner,
            "nohup python3 -m http.server 3000 --bind 127.0.0.1 >/dev/null 2>&1 & sleep 1",
        )
        got = run_in_jail(
            inner,
            'python3 -c "import urllib.request;'
            'print(urllib.request.urlopen(\'http://127.0.0.1:3000\').status)"',
        )
        res.check("later jail process reaches the jail's :3000", got.stdout.strip() == "200")

        import socket

        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", 3000))
                host_free = True
            except OSError:
                host_free = False
        res.check("host :3000 stays free (netns isolated)", host_free)

        members = jail_members(pid_ns)
        res.check("jail owns the dev-server process", members > 1, f"{members} procs")

        os.kill(inner, signal.SIGKILL)
        time.sleep(1.0)
        res.check("teardown reaps every descendant", jail_members(pid_ns) == 0)
        inner = None
    finally:
        for pid in (inner, outer.pid):
            if pid:
                try:
                    os.kill(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        outer.wait(timeout=5)
        if args.keep:
            print(f"\nscratch kept at {root}")
        else:
            shutil.rmtree(root, ignore_errors=True)

    print("\nall checks passed" if res.ok else "\nsome checks failed")
    return 0 if res.ok else 1


def jail_members(pid_ns: str) -> int:
    count = 0
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if os.readlink(entry / "ns" / "pid") == pid_ns:
                count += 1
        except OSError:
            continue
    return count


if __name__ == "__main__":
    sys.exit(main())
