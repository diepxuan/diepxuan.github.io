#!/usr/bin/env python3
"""Tim + tai PDF goc (ky so) cua van ban phap luat, luu metadata.

Chay: python3 scripts/crawl_pdf.py [--limit N] [--docid <id>] [--dry-run]

Nguon PDF: vanban.chinhphu.vn detail page (?pageid=27160&docid=<id>) chua link
datafiles.chinhphu.vn/*.pdf (file ky so). Bo luu tru: GitHub Releases (Sếp quyết
2026-12-18) — KHONG commit PDF vao git (repo da ~1GB, PDF trung binh ~8MB).

Script lam 3 viec:
  1. Voi tung van ban trong van-ban/ (hoac queue) chua co pdf_url: mo trang
     detail theo docid -> tim link PDF -> HEAD kiem tra ton tai.
  2. Tai PDF ve tmp/pdf-cache/ (gitignored) de OCR fallback dung sau.
  3. Ghi `pdf_url` (nguon goc) + `pdf_release` (ten asset tren Release) vao
     front matter cua file .md — KHONG sua noi dung.

Upload Release: script `upload_pdf_release.py` (chay sau, can GH_TOKEN) — tach
rieng de crawl_pdf.py chay duoc ca khi chua co token.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VANBAN = ROOT / "van-ban"
PDF_CACHE = ROOT / "tmp" / "pdf-cache"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
DETAIL = "https://vanban.chinhphu.vn/?pageid=27160&docid={docid}"


def fetch(url: str, timeout: int = 30, binary: bool = False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read() if binary else r.read().decode("utf-8", "replace")
    except (urllib.error.URLError, TimeoutError) as e:
        print(f"  [err] {url}: {e}")
        return None


def norm_code(s: str) -> str:
    """109/2026/TT-BCA -> 1092026ttbca (so sanh khong phan biet dau/hoa)."""
    s = str(s).lower().replace("đ", "d")
    return re.sub(r"[^a-z0-9]", "", s)


def detail_of(docid: str) -> tuple[str | None, str]:
    """Mo trang detail -> (link PDF, tieu de). Tieu de de xac thuc so hieu."""
    if not docid:
        return None, ""
    page = fetch(DETAIL.format(docid=docid))
    if not page:
        return None, ""
    ti = re.search(r"<title>(.*?)</title>", page, re.S)
    title = re.sub(r"\s+", " ", ti.group(1)).strip() if ti else ""
    m = re.search(r'https?://[^\s"\'<>]+?\.pdf', page)
    return (m.group(0) if m else None), title


def pdf_url_of(docid: str) -> str | None:
    return detail_of(docid)[0]


def head_ok(url: str) -> int | None:
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="HEAD")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return int(r.headers.get("Content-Length", "0"))
    except (urllib.error.URLError, TimeoutError):
        return None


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


def has_url(path: Path) -> bool:
    fm, _ = read_fm(path)
    return bool(re.search(r"^(pdf_url|pdf|nguon_pdf):", fm, re.M))


def set_field(fm: str, key: str, value: str) -> str:
    q = '"' + str(value).replace('"', '\\"') + '"'
    line = f"{key}: {q}"
    if re.search(rf"^{key}:", fm, re.M):
        return re.sub(rf"^{key}:.*$", line, fm, count=1, flags=re.M)
    return fm.rstrip("\n") + "\n" + line


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=20, help="toi da bao nhieu van ban moi lan")
    ap.add_argument("--docid", help="chi xu ly 1 docid")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    todo: list[tuple[Path, str]] = []
    for p in sorted(VANBAN.rglob("*.md")):
        if any(x in p.parts for x in ("_layouts", "crawled", "phap-dien", "2026-archive", "tracking")):
            continue
        if has_url(p):
            continue
        fm, _ = read_fm(p)
        m = re.search(r'^docid:\s*"?([\w-]+)"?', fm, re.M)
        if not m:
            continue
        if args.docid and m.group(1) != args.docid:
            continue
        if not m.group(1).isdigit():
            continue   # docid dang so hieu (49/2026/TT-BKHCN) -> khong tra duoc
        todo.append((p, m.group(1)))
    todo.sort(key=lambda x: x[0].name)
    total = len(todo)
    todo = todo[: args.limit]

    print(f"Van ban chua co pdf_url: {total} (xu ly {len(todo)} lan nay)")
    found = ok = missing = 0
    for p, docid in todo:
        fm0, _ = read_fm(p)
        code = ""
        mc = re.search(r'^so_hieu:\s*"?([^"\n]+)"?', fm0, re.M)
        if mc:
            code = mc.group(1).strip()
        if not code:
            mt = re.search(r'^title:\s*"?([^"\n]+)"?', fm0, re.M)
            if mt:
                code = mt.group(1).strip()
        url, dtitle = detail_of(docid)
        if not url:
            missing += 1
            print(f"  [no-pdf] {p.relative_to(ROOT)} docid={docid}")
            continue
        # Xac thuc: tieu de trang detail phai chua so hieu cua van ban.
        # Neu khong khop -> docid sai (vd 109/TT-BCA tro toi 96/TT-BTC) -> bo qua.
        # so_hieu co the kem chu ("105/2026/TT-BCA phuc hoi...") -> rut token so hieu.
        mcode = re.search(r"\d+\s*/\s*\d{4}\s*/\s*[A-Za-zĐđ-]+(?:\s*/\s*[A-Za-zĐđ-]+)?", code)
        key = mcode.group(0) if mcode else code
        if key and norm_code(key) not in norm_code(dtitle):
            missing += 1
            print(f"  [mismatch] {p.relative_to(ROOT)} code={code} docid={docid} title={dtitle[:60]}")
            continue
        found += 1
        size = head_ok(url)
        if size is None:
            missing += 1
            print(f"  [bad] {p.relative_to(ROOT)} url={url}")
            continue
        fm, body = read_fm(p)
        if args.dry_run:
            print(f"  [dry] {p.relative_to(ROOT)} {size//1024} KB {url[:70]}")
            continue
        # Chi ghi pdf_url (link nguon). KHONG ghi pdf_release o day: chi
        # pdf_release_upload.py moi ghi khi asset da upload that, neu khong se
        # sinh nut "Tai PDF" tro toi asset chua ton tai (404).
        fm = set_field(fm, "pdf_url", url)
        write_fm(p, fm, body)
        ok += 1
        print(f"  [ok]  {p.relative_to(ROOT)} {size//1024} KB")

    print(f"Ket qua: found={found} updated={ok} missing={missing}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
