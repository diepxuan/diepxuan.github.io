#!/usr/bin/env python3
"""Discovery van ban phap luat moi tu vanban.chinhphu.vn.

Chay: python3 scripts/crawl_discover.py [--dry-run] [--json out.json]

Nguyen tac:
  - Duong dan tinh tu __file__ (chay duoc tren GitHub Actions / moi may).
  - Khong hardcode /tmp, /data, /root.
  - Idempotent: chay lai khong sinh trung.
  - Chi ghi vao automation/crawl/ — KHONG sua van-ban/.

Ket qua:
  automation/crawl/queue.json   hang doi van ban chua crawl
  automation/crawl/state.json   trang thai discovery (seen_docids, last_poll_at)
  stdout: bao cao ngan
"""
from __future__ import annotations

import argparse
import html as html_mod
import json
import re
import sys
import unicodedata
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST_URL = "https://vanban.chinhphu.vn/he-thong-van-ban?classid=1&mode=1&maxresults=50"
UA = "Mozilla/5.0"
DETAIL_URL = "https://vanban.chinhphu.vn/?pageid=27160&docid={}"

AUTOMATION = ROOT / "automation" / "crawl"
QUEUE_FILE = AUTOMATION / "queue.json"
STATE_FILE = AUTOMATION / "state.json"


def fetch(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "vi-VN,vi;q=0.9"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def norm_code(s: str) -> str:
    """Chuan hoa so hieu: bo ky tu Cyrillic, dau cach, khong dau."""
    t = unicodedata.normalize("NFC", s)
    t = t.replace("\u0420", "P").replace("\u0421", "C").replace("\u041d", "H").replace("\u0422", "T")
    t = t.replace("\u00d0", "D").replace("\u0110", "D").replace("đ", "d").replace("Đ", "D")
    t = t.upper()
    return re.sub(r"[^0-9A-Z/]", "", t)


def parse_list(page_html: str) -> list[dict]:
    """Parse cac hang trong trang listing."""
    rows = re.findall(
        r'docid=(\d+)&classid=1\'>\s*<span class="code">([^<]+)</span>\s*'
        r'<span class="issue-v2">([^<]+)</span>',
        page_html,
    )
    out = []
    for docid, code, date in rows:
        out.append({
            "docid": docid.strip(),
            "so_hieu": html_mod.unescape(code).strip(),
            "so_hieu_norm": norm_code(html_mod.unescape(code)),
            "issue_date": date.strip(),
        })
    # Xoa trung docid trong cung trang
    seen: set[str] = set()
    uniq = []
    for r in out:
        if r["docid"] in seen:
            continue
        seen.add(r["docid"])
        uniq.append(r)
    return uniq


def existing_codes() -> set[str]:
    """Tap so hieu da co trong van-ban/ (tu front matter docid/so-hieu/title)."""
    codes: set[str] = set()
    for p in (ROOT / "van-ban").rglob("*.md"):
        try:
            head = p.read_text(encoding="utf-8", errors="ignore")[:800]
        except Exception:
            continue
        for m in re.finditer(r"(?im)^(?:docid|so-hieu|so_hieu):\s*([0-9]{1,4}/\d{4}/[A-Za-z0-9\-Đđ]+)", head):
            codes.add(norm_code(m.group(1)))
    return codes


def load_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--json", help="ghi ket qua ra file")
    args = ap.parse_args()

    page = fetch(LIST_URL)
    rows = parse_list(page)

    state = load_json(STATE_FILE, {"seen_docids": [], "last_poll_at": None, "totals": {}})
    queue = load_json(QUEUE_FILE, {"schema_version": 1, "entries": []})

    seen = set(state.get("seen_docids", []))
    in_queue = {e.get("docid") for e in queue.get("entries", [])}
    have = existing_codes()

    fresh = []
    for r in rows:
        if r["docid"] in seen or r["docid"] in in_queue:
            continue
        if r["so_hieu_norm"] in have:
            continue  # da co file trong van-ban/
        fresh.append(r)

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    print(f"Listing: {len(rows)} van ban | da thay: {len(seen)} | moi: {len(fresh)}")
    for r in fresh[:10]:
        print(f"  {r['docid']}  {r['so_hieu']}  {r['issue_date']}")

    if args.json:
        Path(args.json).write_text(
            json.dumps({"listing": rows, "fresh": fresh}, ensure_ascii=False, indent=1),
            encoding="utf-8",
        )

    if args.dry_run:
        print("(dry-run: khong ghi file)")
        return 0

    # Ghi queue + state
    AUTOMATION.mkdir(parents=True, exist_ok=True)
    for r in fresh:
        queue["entries"].append({
            "docid": r["docid"],
            "so_hieu": r["so_hieu"],
            "so_hieu_norm": r["so_hieu_norm"],
            "issue_date": r["issue_date"],
            "stage": "discover",
            "status": "queued",
            "attempts": 0,
            "last_crawl": None,
        })

    state["seen_docids"] = sorted(seen | {r["docid"] for r in rows})[-5000:]
    state["last_poll_at"] = now
    state["totals"] = {
        "listing_rows": len(rows),
        "queued": len(queue["entries"]),
        "seen": len(state["seen_docids"]),
    }

    QUEUE_FILE.write_text(json.dumps(queue, ensure_ascii=False, indent=1), encoding="utf-8")
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Da ghi: {QUEUE_FILE.relative_to(ROOT)} ({len(queue['entries'])} entry), "
          f"{STATE_FILE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
