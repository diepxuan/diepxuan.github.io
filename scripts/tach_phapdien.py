#!/usr/bin/env python3
"""Tach trang de muc Bo Phap dien ra khoi van-ban/ -> phap-dien/.

Ky: 2026-12-18. Mot lan chay (idempotent: bo qua file da o phap-dien/).

Truoc: van-ban/<de-muc>.md va van-ban/<nhom>/<de-muc>.md (cung '## Danh sách
dieu khoan'). Khong phai van ban phap luat -> nam trong /van-ban/ lam nguoi
doc hieu nham. Sau: phap-dien/... voi permalink /phap-dien/...

Khong sua noi dung, chi doi vi tri + permalink (tieng Viet giu nguyen).
"""
from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
V = ROOT / "van-ban"
P = ROOT / "phap-dien"
MARKER = "## Danh sách điều khoản"     # dau hieu trang de muc phap dien
OLD_ROOT = "/van-ban/"
NEW_ROOT = "/phap-dien/"


def is_topic(p: Path) -> bool:
    try:
        return MARKER in p.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return False


def main() -> int:
    moved = 0
    if not V.is_dir():
        print("khong co van-ban/")
        return 1

    for p in list(V.rglob("*.md")):
        if any(x in p.parts for x in ("_layouts", "crawled", "phap-dien", "2026-archive", "tracking")):
            continue
        if not is_topic(p):
            continue
        rel = p.relative_to(V)
        dst = P / rel
        if dst.exists():
            # da chuyen truoc do
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)

        raw = p.read_text(encoding="utf-8")
        new = raw.replace(f"permalink: {OLD_ROOT}", f"permalink: {NEW_ROOT}")
        # link noi bo tuong doi: dan-so-.../tre-em/ giu nguyen vi cau truc thu muc
        # tuong doi giong het (root -> group -> sub). Chi doi permalink o tren.

        dst.write_text(new, encoding="utf-8")
        p.unlink()
        moved += 1

    # don thu muc rong
    for d in sorted(V.rglob("*"), key=lambda x: -len(x.parts)):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    print(f"Da chuyen: {moved} trang phap dien -> phap-dien/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
