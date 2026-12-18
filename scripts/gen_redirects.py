#!/usr/bin/env python3
"""Sinh src/data/redirects.json: URL /van-ban/ cu -> /phap-dien/ moi.

Chay mot lan sau khi tach 256 trang phap dien (tach_phapdien.py). Doc lai
permalink cu tu git (origin/main) va permalink moi tu phap-dien/, sinh map
{old: new} de build.mjs phat trang redirect (meta refresh + canonical).

Chay: python3 scripts/gen_redirects.py
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "data" / "redirects.json"
MARKER = "## Danh sách điều khoản"


def show(rev: str, path: str) -> str | None:
    r = subprocess.run(["git", "show", f"{rev}:{path}"], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None


def permalink(text: str) -> str | None:
    m = re.search(r"^permalink:\s*(\S+)", text[:1500], re.M)
    return m.group(1) if m else None


def main() -> int:
    old: dict[str, str] = {}      # old permalink -> ten file (de tim new)
    listing = subprocess.run(
        ["git", "ls-tree", "-r", "--name-only", "origin/main", "van-ban"],
        capture_output=True, text=True,
    ).stdout.splitlines()
    for path in listing:
        if not path.endswith(".md"):
            continue
        t = show("origin/main", path)
        if not t or MARKER not in t:
            continue
        p = permalink(t)
        if p and p.startswith("/van-ban/"):
            old[p] = path

    # permalink moi trong phap-dien/
    new = {}
    for p in (ROOT / "phap-dien").rglob("*.md"):
        t = p.read_text(encoding="utf-8", errors="ignore")
        pm = permalink(t)
        if pm and pm.startswith("/phap-dien/"):
            new[str(p.relative_to(ROOT)).replace("\\", "/")] = pm

    links: dict[str, str] = {}
    miss = 0
    for old_perm, src in old.items():
        # src: van-ban/x.md hay van-ban/nhom/x.md -> phap-dien/...
        rel = src[len("van-ban/"):]
        target = new.get("phap-dien/" + rel)
        if target:
            links[old_perm] = target
        else:
            miss += 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps({"generated": "2026-12-18", "links": dict(sorted(links.items()))},
                   ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"redirects: {len(links)} | khong tim duoc: {miss}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
