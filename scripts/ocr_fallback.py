#!/usr/bin/env python3
"""OCR fallback: van ban thieu toan van -> PDF goc -> OCR -> markdown.

Sếp quyết 2026-12-18: bat OCR fallback tu dong trong workflow legal-sync.

Khi nao chay:
  - File van-ban/*.md khong co heading Điều/Chương va than bai ngan
    (< 4000 ky tu), hoac file trong queue bi 'blocked' (khong lay duoc text
    tu luatvietnam) -> neu co PDF goc thi lay no lam nguon.
  - Chi chay khi PDF co that (pdf_url / pdf_goc / nguon_pdf / pdf) hoac tim
    duoc qua docid (tai dung crawl_pdf.py).

Nguyen tac (theo OCR_QUALITY_GATE.md):
  - Khong commit ghi chu crawler vao noi dung public.
  - Text layer co san thi dung pdftotext (nhanh, chinh xac hon OCR) truoc.
  - Chi OCR trang nao text layer khong du.
  - OCR xong chay lai gate; khong dat -> khong ghi.
  - KHONG sua front matter ngoai viec them phuong_phap_so_hoa/pdf fields.

Usage:
    python3 scripts/ocr_fallback.py [--limit N] [--dry-run]
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VANBAN = ROOT / "van-ban"
CACHE = ROOT / "tmp" / "pdf-cache"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"

sys.path.insert(0, str(ROOT / "scripts"))

MIN_TEXT_PER_PAGE = 300   # < 300 ky tu/trang -> coi nhu scan, can OCR


def run(cmd: list[str], timeout: int = 300):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except (subprocess.TimeoutExpired, FileNotFoundError) as e:
        print(f"  [err] {' '.join(cmd[:3])}: {e}")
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


def set_field(fm: str, key: str, value: str) -> str:
    q = '"' + str(value).replace('"', '\\"').replace("\n", " ") + '"'
    line = f"{key}: {q}"
    if re.search(rf"^{key}:", fm, re.M):
        return re.sub(rf"^{key}:.*$", line, fm, count=1, flags=re.M)
    return fm.rstrip("\n") + "\n" + line


def pdf_url_from_fm(fm: str) -> str | None:
    for k in ("pdf_url", "pdf_goc", "nguon_pdf", "pdf"):
        m = re.search(rf'^{k}:\s*"?([^"\n]+)"?', fm, re.M)
        if m and m.group(1).strip().startswith("http"):
            return m.group(1).strip()
    return None


def docid_from_fm(fm: str) -> str | None:
    m = re.search(r'^docid:\s*"?([\w.-]+)"?', fm, re.M)
    return m.group(1) if m else None


def needs_ocr(fm: str, body: str) -> bool:
    """TRUE chi khi van ban la STUB (thieu toan van that).

    Van ban ngan nhu Lenh cong bo Luat (~800 ky tu) hay Quyet dinh la noi dung
    DAY DU — KHONG phai stub. Neu chi xet "khong co Dieu/Chuong + ngan" thi OCR
    se ghi de noi dung sach bang OCR co the sai.
    """
    if re.search(r"^#{2,3}\s+(Điều|Chương)\b", body, re.M):
        return False
    # "Đang cập nhật" cũng có thể nằm trong bang thong tin cua VAN BAN DAY DU
    # (vd Số công báo Đang cập nhật) -> phai kem dieu kien than bai ngan.
    if len(body.strip()) >= 4000:
        return False
    head = body[:6000].lower()
    return ("đang cập nhật" in head
            or "chưa có nội dung" in head
            or "chưa crawl" in head
            or "stub" in head[:400]
            or "status: stub" in fm.lower())


def download(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 1000:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            data = r.read()
        if data[:4] != b"%PDF":
            print(f"  [err] khong phai PDF: {url[:70]}")
            return False
        dest.write_bytes(data)
        return True
    except Exception as e:  # noqa: BLE001
        print(f"  [err] tai PDF: {e}")
        return False


def pdf_text(pdf: Path) -> tuple[str, int]:
    """pdftotext -> (text, so trang)."""
    r = run(["pdftotext", "-layout", str(pdf), "-"], timeout=120)
    if r is None or r.returncode != 0:
        return "", 0
    info = run(["pdfinfo", str(pdf)], timeout=60)
    pages = 0
    if info and info.returncode == 0:
        m = re.search(r"^Pages:\s+(\d+)", info.stdout, re.M)
        if m:
            pages = int(m.group(1))
    return r.stdout, pages


def ocr_pdf_pages(pdf: Path, lang: str = "vie") -> str:
    """pdftoppm 200 DPI + tesseract tung trang -> text gop."""
    parts = []
    with tempfile.TemporaryDirectory() as td:
        r = run(["pdftoppm", "-r", "200", "-png", str(pdf), str(Path(td) / "page")], timeout=600)
        if r is None or r.returncode != 0:
            return ""
        imgs = sorted(Path(td).glob("page*.png"))
        for i, img in enumerate(imgs, 1):
            out_base = Path(td) / f"out{i}"
            rr = run(["tesseract", str(img), str(out_base), "-l", lang], timeout=240)
            if rr is not None and rr.returncode == 0:
                txt = out_base.with_suffix(".txt")
                if txt.exists():
                    parts.append(txt.read_text(encoding="utf-8", errors="replace"))
            if i % 10 == 0:
                print(f"    OCR {i}/{len(imgs)}...")
    return "\n".join(parts)


def text_to_md(text: str) -> str:
    """Doi text OCR/pdftotext thanh markdown cho van ban phap luat.

    Chỉ nhan dien cau truc ro rang:
      - 'Chương I' / 'Chương II ...' -> ## Chương
      - 'Điều 1.' / 'Điều 2 ...' (dau dong) -> ### Điều
    Khong tu bia noi dung.
    """
    out: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            if out and out[-1] != "":
                out.append("")
            continue
        m = re.match(r"^(Chương\s+[IVXLCDM]+[\.:]?\s*.*)$", line)
        if m and len(line) < 140:
            out.append("## " + m.group(1).strip())
            out.append("")
            continue
        m = re.match(r"^(Điều\s+(\d+)\.\s*.*)$", line)
        if m and len(line) < 200:
            out.append("### " + m.group(1).strip())
            out.append("")
            continue
        out.append(line)
    return "\n".join(out).strip() + "\n"



def gate_check(fm: str, body: str) -> tuple[bool, int]:
    """Chay ocr_quality_gate_scan.py tren noi dung se ghi. (ok, so loi)."""
    import subprocess as sp
    import tempfile as tf
    with tf.TemporaryDirectory() as td:
        f = Path(td) / "candidate.md"
        f.write_text("---\n" + fm + "\n---\n\n" + body, encoding="utf-8")
        r = sp.run([sys.executable, str(ROOT / "scripts" / "ocr_quality_gate_scan.py"), str(f)],
                   capture_output=True, text=True)
        if r.returncode == 0:
            return True, 0
        m = re.search(r"OCR issues:\s*(\d+)", r.stdout)
        return False, int(m.group(1)) if m else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=3)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    todo = []
    for p in sorted(VANBAN.rglob("*.md")):
        if any(x in p.parts for x in ("_layouts", "crawled", "phap-dien", "2026-archive", "tracking")):
            continue
        fm, body = read_fm(p)
        if not fm:
            continue
        if not needs_ocr(fm, body):
            continue
        url = pdf_url_from_fm(fm)
        if not url:
            continue   # chua co PDF -> crawl_pdf.py lo truoc
        todo.append((p, fm, body, url))

    total = len(todo)
    todo = todo[: args.limit]
    print(f"Van ban can OCR fallback: {total} (xu ly {len(todo)} lan nay)")
    if not todo:
        return 0

    ok = fail = 0
    for p, fm, body, url in todo:
        print(f"- {p.relative_to(ROOT)}")
        if args.dry_run:
            print(f"    [dry] PDF {url[:70]}")
            continue
        dest = CACHE / re.sub(r"[^A-Za-z0-9._-]", "-", Path(url).name)
        if not download(url, dest):
            fail += 1
            continue
        txt, pages = pdf_text(dest)
        per_page = len(txt) / max(pages, 1)
        method = "pdftotext"
        if per_page < MIN_TEXT_PER_PAGE:
            print(f"    text layer {per_page:.0f} ky tu/trang -> OCR {pages} trang")
            txt = ocr_pdf_pages(dest)
            method = f"Tesseract OCR {pages} trang (pdftoppm 200 DPI)"
        if len(txt.strip()) < 500:
            print("    [skip] khong lay duoc text")
            fail += 1
            continue
        md = text_to_md(txt)
        if not re.search(r"^#{2,3}\s+(Điều|Chương)\b", md, re.M):
            print("    [skip] OCR khong nhan duoc dieu/chuong -> khong ghi")
            fail += 1
            continue
        # ghep lai: giu front matter + phan dau than bai, thay phan 'VAN BAN' cu
        fm2 = set_field(fm, "phuong_phap_so_hoa", f"{method} tu PDF ky so ({url.split('/')[-1]})")
        newbody = body
        marker = "## VĂN BẢN"
        if marker in newbody:
            # giu phan truoc marker (bang thong tin, tieu de) + them text moi
            head = newbody.split(marker, 1)[0].rstrip()
            newbody = head + "\n\n---\n\n" + marker + "\n\n" + md
        else:
            newbody = body.rstrip() + "\n\n" + md
        # Tu kiem OCR quality gate TRUOC khi ghi: workflow gate chay sau buoc
        # nay, neu da ghi file loi thi ca job fail. Kiem o day -> khong ghi
        # file ban; file goc giu nguyen va se duoc thu lai lan sau.
        tmp_ok, issues = gate_check(fm2, newbody)
        if not tmp_ok:
            print(f"    [skip] gate phat hien {issues} loi OCR -> khong ghi")
            fail += 1
            continue
        write_fm(p, fm2, newbody)
        ok += 1
        print(f"    [ok] {method}: {len(md)} ky tu")

    print(f"Ket qua: updated={ok} fail={fail}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
