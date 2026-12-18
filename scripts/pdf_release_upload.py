#!/usr/bin/env python3
"""Tai PDF goc va upload len GitHub Releases (Sếp quyết 2026-12-18).

Chay: python3 scripts/pdf_release_upload.py [--limit N] [--dry-run] [--release-tag vanban-pdf]

Vi sao Release: repo ~1 GB, PDF trung binh 8 MB, mot van ban 77 trang ~ 2.6 MB.
Khong commit vao git. Release asset co URL on dinh, mien phi.

Script doc front matter cac file van-ban/ co `pdf_url` + `pdf_release`, tai PDF
ve tmp/pdf-cache/ (gitignored), upload len Release tag (mac dinh `vanban-pdf`,
tao moi neu chua co), roi ghi `pdf_size` vao front matter.

Bien moi truong: GH_TOKEN hoac dung `gh auth` cua runner. Script goi `gh`
(da co san tren runner GitHub Actions).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VANBAN = ROOT / "van-ban"
CACHE = ROOT / "tmp" / "pdf-cache"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
DEFAULT_TAG = "vanban-pdf"


def fetch_bytes(url: str, timeout: int = 120):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except Exception as e:  # noqa: BLE001
        print(f"  [err] tai {url}: {e}")
        return None


def gh(*args: str, check: bool = False):
    tok = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    env = dict(os.environ)
    if tok:
        env["GH_TOKEN"] = tok
    return subprocess.run(["gh", *args], capture_output=True, text=True, env=env, check=check)


def ensure_release(tag: str) -> bool:
    if gh("release", "view", tag).returncode == 0:
        return True
    r = gh("release", "create", tag, "--title", "PDF gốc văn bản pháp luật",
           "--notes", "PDF ký số gốc từ datafiles.chinhphu.vn — lưu ngoài git (repo ~1GB).")
    if r.returncode != 0:
        print(f"  [err] tao release {tag}: {r.stderr.strip()[:200]}")
        return False
    return True


def read_fm(path: Path) -> tuple[str, str]:
    t = path.read_text(encoding="utf-8", errors="ignore")
    if not t.startswith("---"):
        return "", t
    end = t.find("\n---\n", 4)
    if end == -1:
        return "", t
    return t[4:end], t[end + 5:]


def write_fm(path: Path, fm: str, body: str) -> None:
    path.write_text("---\n" + fm.rstrip("\n") + "\n---\n\n" + body.lstrip("\n"), encoding="utf-8")


def set_field(fm: str, key: str, value: str) -> str:
    line = f"{key}: {value}"
    if re.search(rf"^{key}:", fm, re.M):
        return re.sub(rf"^{key}:.*$", line, fm, count=1, flags=re.M)
    return fm.rstrip("\n") + "\n" + line


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=20)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--release-tag", default=DEFAULT_TAG)
    ap.add_argument("--skip-ocr", action="store_true", help="khong tai PDF ve cache de OCR")
    args = ap.parse_args()

    items = []
    for p in sorted(VANBAN.rglob("*.md")):
        if any(x in p.parts for x in ("_layouts", "crawled", "phap-dien", "2026-archive", "tracking")):
            continue
        fm, _ = read_fm(p)
        mu = re.search(r'^pdf_url:\s*"?([^"\n]+)"?', fm, re.M)
        if not mu:
            continue
        ms = re.search(r"^pdf_size:", fm, re.M)
        if ms:
            continue   # da upload lan truoc
        mr = re.search(r'^pdf_release:\s*"?([^"\n]+)"?', fm, re.M)
        # Ten asset: uu tien pdf_release (ten co the co nguon), khong thi lay
        # theo ten file .md.
        asset = mr.group(1).strip() if mr else (p.stem + ".pdf")
        items.append((p, mu.group(1).strip(), asset))

    total = len(items)
    items = items[: args.limit]
    print(f"PDF chua upload: {total} (xu ly {len(items)} lan nay), tag={args.release_tag}")
    if args.dry_run:
        for p, url, asset in items:
            print(f"  [dry] {asset} <- {url[:70]}")
        return 0
    if total == 0:
        return 0

    CACHE.mkdir(parents=True, exist_ok=True)
    if not ensure_release(args.release_tag):
        return 1

    # Asset da co tren Release: khong tai lai / upload lai (idempotent).
    # Size lay tu Release de ghi pdf_size, van ban van duoc danh dau da upload.
    existing = {}
    rv = gh("release", "view", args.release_tag, "--json", "assets")
    if rv.returncode == 0:
        try:
            for a in json.loads(rv.stdout).get("assets", []):
                existing[a["name"]] = int(a.get("size") or 0)
        except Exception:  # noqa: BLE001
            existing = {}

    ok = skip = fail = 0
    for p, url, asset in items:
        name = asset.split("/")[-1]
        asset_name = re.sub(r"[^A-Za-z0-9._-]", "-", name)
        if asset_name in existing:
            fm, body = read_fm(p)
            fm = set_field(fm, "pdf_release", asset_name)
            fm = set_field(fm, "pdf_release_tag", args.release_tag)
            fm = set_field(fm, "pdf_size", str(existing[asset_name]))
            write_fm(p, fm, body)
            skip += 1
            print(f"  [skip] {asset_name} da co tren Release ({existing[asset_name]//1024} KB)")
            continue
        dest = CACHE / name
        if not dest.exists():
            data = fetch_bytes(url)
            if not data:
                fail += 1
                continue
            if data[:4] != b"%PDF":
                print(f"  [err] khong phai PDF: {p.relative_to(ROOT)}")
                fail += 1
                continue
            dest.write_bytes(data)
        size = dest.stat().st_size
        r = gh("release", "upload", args.release_tag, str(dest), "--clobber")
        if r.returncode != 0:
            print(f"  [err] upload {asset_name}: {r.stderr.strip()[:150]}")
            fail += 1
            continue
        fm, body = read_fm(p)
        fm = set_field(fm, "pdf_release", asset_name)
        fm = set_field(fm, "pdf_release_tag", args.release_tag)
        fm = set_field(fm, "pdf_size", str(size))
        write_fm(p, fm, body)
        ok += 1
        print(f"  [ok]  {asset_name} {size//1024} KB")
        if not args.skip_ocr:
            # cache giu lai de buoc OCR fallback dung ngay sau
            pass

    print(f"Ket qua: uploaded={ok} skipped={skip} fail={fail}")
    return 0 if fail == 0 else 0  # khong fail job vi PDF khong co la binh thuong


if __name__ == "__main__":
    sys.exit(main())
