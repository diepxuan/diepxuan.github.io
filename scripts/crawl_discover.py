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
SITEMAP_DIR = AUTOMATION / "sitemap"

# luatvietnam: WAF chan UA ngan ("Mozilla/5.0" -> 403), can UA day du.
LV_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
         "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
LV_SITEMAPS = [f"document{i}" for i in range(1, 6)]
LV_SITEMAP_URL = "https://luatvietnam.vn/sitemap_document{}.xml"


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
        raw_code = html_mod.unescape(code).strip()
        # vanban.chinhphu.vn co ban tra Cyrillic (Р U+0420) trong so hieu ->
        # chuan hoa de hien thi va so khop, tranh 2 file cho cung van ban.
        clean_code = raw_code.translate(str.maketrans({
            "\u0420": "P", "\u0421": "C", "\u041d": "H", "\u0422": "T",
            "\u0423": "Y", "\u0410": "A", "\u0412": "B", "\u0415": "E",
        })).replace("\u00d0", "D")
        out.append({
            "docid": docid.strip(),
            "so_hieu": clean_code,
            "so_hieu_norm": norm_code(clean_code),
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


def lv_fetch(url: str, timeout: int = 45) -> str:
    req = urllib.request.Request(url, headers={
        "User-Agent": LV_UA,
        "Accept-Language": "vi-VN,vi;q=0.9",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def lv_sitemap_urls(name: str) -> list[str]:
    """Doc sitemap luatvietnam (cache trong automation/crawl/sitemap/)."""
    SITEMAP_DIR.mkdir(parents=True, exist_ok=True)
    cache = SITEMAP_DIR / f"{name}.xml"
    if not cache.exists():
        cache.write_text(lv_fetch(LV_SITEMAP_URL.format(name[8:] if name.startswith("document") else name)),
                        encoding="utf-8")
    xml = cache.read_text(encoding="utf-8", errors="ignore")
    return re.findall(r"<loc>\s*(https?://[^<\s]+)\s*</loc>", xml)


def lv_doc_code(url: str) -> tuple[str, str] | None:
    """URL -> ('57-2026-qh16', '57/2026/QH16').

    Ten file dang: nghi-quyet-57-2026-qh16-dau-tu-...-460693-d1.html
    """
    fn = url.rsplit("/", 1)[-1]
    m = re.match(
        r"^(nghi-dinh|nghi-quyet|thong-tu|quyet-dinh|luat|phap-lenh|chi-thi|lenh|cong-van)"
        r"-(\d+)-(\d{4})-(.+?)-(\d+)-d\d+\.html$", fn)
    if not m:
        return None
    _typ, num, year, rest, _vid = m.groups()
    toks = rest.split("-")
    for take in (2, 1, 3):
        cand = "-".join(toks[:take]).lower()
        if re.fullmatch(r"(nq|nd|tt|qd)-[a-z]{2,6}|qh\d{1,2}", cand):
            return f"{num}-{year}-{cand}", f"{num}/{year}/{cand.upper()}"
    return None


def existing_slugs() -> set[str]:
    """Tap stem file da co trong van-ban/ (179-2026-tt-btc)."""
    return {p.stem for p in (ROOT / "van-ban").rglob("*.md")}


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
    ap.add_argument("--backfill", action="store_true",
                    help="nap them van ban con thieu tu sitemap luatvietnam (documentN)")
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

    # --- Backfill tu sitemap luatvietnam -------------------------------------
    # Listing vanban.chinhphu.vn chi tra 50 hang trang dau -> khong bao gio phu
    # duoc backlog. Sitemap luatvietnam (document1..385, sort giam dan theo id)
    # la danh muc day du hon; dung no de nap lai nhung van ban bi bo lot.
    backfill = 0
    if args.backfill:
        stems = existing_slugs()
        seen_codes = {e.get("so_hieu_norm") for e in queue.get("entries", [])}
        for name in LV_SITEMAPS:
            try:
                urls = lv_sitemap_urls(name)
            except Exception as ex:
                print(f"  [backfill] loi sitemap {name}: {ex}")
                continue
            for u in urls:
                if not u.endswith("-d1.html"):
                    continue
                parsed = lv_doc_code(u)
                if not parsed:
                    continue
                slug, code = parsed
                if slug in stems:
                    continue
                norm = norm_code(code)
                if norm in seen_codes:
                    continue
                seen_codes.add(norm)
                queue["entries"].append({
                    "docid": "", "so_hieu": code, "so_hieu_norm": norm,
                    "issue_date": "", "nguon_url": u,
                    "stage": "discover", "status": "queued", "attempts": 0,
                    "last_crawl": None,
                })
                backfill += 1
        print(f"Backfill tu sitemap: {backfill} van ban moi")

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
        "backfill": backfill,
    }

    QUEUE_FILE.write_text(json.dumps(queue, ensure_ascii=False, indent=1), encoding="utf-8")
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Da ghi: {QUEUE_FILE.relative_to(ROOT)} ({len(queue['entries'])} entry), "
          f"{STATE_FILE.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
