#!/usr/bin/env python3
"""Lay toan van van ban phap luat tu luatvietnam.vn.

Chay: python3 scripts/crawl_fulltext.py [--limit N] [--dry-run] [--docid <id>]

Nguon: luatvietnam.vn (Chrome UA — WAF chan UA ngan).
Toan van: div[data-role="content-body"] (KHONG phai .the-document-body —
class do xuat hien 2 lan, lan dau la khoi TOM TAT AI).

Nguyen tac:
  - Duong dan tinh tu __file__.
  - Ghi van-ban/<group>/<so>-<loai>.md theo format hien hanh.
  - Cap nhat automation/crawl/queue.json stage/status.
  - Idempotent: bo qua entry da co file.
"""
from __future__ import annotations

import argparse
import html as html_mod
import json
import re
import sys
import time
import urllib.request
import urllib.error
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUTOMATION = ROOT / "automation" / "crawl"
QUEUE_FILE = AUTOMATION / "queue.json"
STATE_FILE = AUTOMATION / "state.json"
SITEMAP_DIR = AUTOMATION / "sitemap"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
SITEMAPS = {
    "nghidinh": "https://luatvietnam.vn/sitemap_nghidinh.xml",
    "thongtu": "https://luatvietnam.vn/sitemap_thongtu.xml",
    # document1..385: danh muc toan bo, sap xep giam dan theo id (moi nhat truoc)
    "document1": "https://luatvietnam.vn/sitemap_document1.xml",
    "document2": "https://luatvietnam.vn/sitemap_document2.xml",
    "document3": "https://luatvietnam.vn/sitemap_document3.xml",
    "document4": "https://luatvietnam.vn/sitemap_document4.xml",
    "document5": "https://luatvietnam.vn/sitemap_document5.xml",
}
DELAY = 1.0  # giay giua cac request — chinh sach lich su


def log(*a):
    print(*a, flush=True)


def fetch(url: str, timeout: int = 45) -> str:
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept-Language": "vi-VN,vi;q=0.9",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


# Ky tu Cyrillic trong so hieu (vanban.chinhphu.vn co ban tra ve) —
# vd "436/2026/NĐ-CР" voi Р=U+0420 thay vi P. Phai map truoc khi so khop.
CYRILLIC = str.maketrans({
    "\u0410": "a", "\u0412": "b", "\u0415": "e", "\u041a": "k", "\u041c": "m",
    "\u041d": "h", "\u041e": "o", "\u0420": "p", "\u0421": "c", "\u0422": "t",
    "\u0425": "x", "\u0423": "y",
    "\u0430": "a", "\u0432": "b", "\u0435": "e", "\u043a": "k", "\u043c": "m",
    "\u043d": "h", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0442": "t",
    "\u0445": "x", "\u0443": "y",
})


def normalize_code(s: str) -> str:
    """Chuan hoa ky tu Cyrillic/Đ trong so hieu de hien thi."""
    return s.translate(CYRILLIC).replace("Đ", "D")


def norm_slug(s: str) -> str:
    """179/2026/TT-BTC -> 179-2026-tt-btc (khop slug trong URL luatvietnam)."""
    t = s.lower().strip().translate(CYRILLIC)
    t = t.replace("đ", "d").replace("Đ", "d")
    t = t.replace("/", "-").replace(" ", "-")
    t = re.sub(r"[^0-9a-z\-]", "", t)
    return t


def load_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def load_sitemap(name: str) -> list[str]:
    """Doc sitemap (luu cache trong automation/crawl/sitemap/), tra list URL."""
    SITEMAP_DIR.mkdir(parents=True, exist_ok=True)
    cache = SITEMAP_DIR / f"{name}.xml"
    if not cache.exists():
        log(f"tai sitemap {name} ...")
        cache.write_text(fetch(SITEMAPS[name]), encoding="utf-8")
        time.sleep(DELAY)
    xml = cache.read_text(encoding="utf-8", errors="ignore")
    return re.findall(r"<loc>\s*(https?://[^<\s]+)\s*</loc>", xml)


def find_url(urls: list[str], so_hieu: str) -> str | None:
    """Tim URL chi tiet theo so hieu (bo -d10 du thao, chi lay -d1 VB goc)."""
    slug = norm_slug(so_hieu)          # 179-2026-tt-btc
    # URL dang: .../thong-tu-179-2026-tt-btc-<tieude>-460874-d1.html
    pat = re.compile(rf"-{re.escape(slug)}-")
    for u in urls:
        if u.endswith(".html") and pat.search(u):
            if u.endswith("-d1.html"):
                return u
    # fallback: d10/khac neu khong co d1
    for u in urls:
        if u.endswith(".html") and pat.search(u):
            return u
    return None


def _remove_element(html: str, tag: str, class_marker: str) -> str:
    """Xoa moi element <tag ... class chua class_marker>...</tag>, can bang the.

    Khong dung regex non-greedy: HTML cua luatvietnam co nhieu </div> long nhau,
    regex se khop sai va lam vo can bang the, mat heading Chuong/Dieu.
    """
    out = []
    pos = 0
    open_re = re.compile(rf"<{tag}\b[^>]*class=\"[^\"]*{re.escape(class_marker)}[^\"]*\"[^>]*>")
    while True:
        m = open_re.search(html, pos)
        if not m:
            out.append(html[pos:])
            break
        out.append(html[pos:m.start()])
        j = html.find(">", m.start())
        k = j + 1
        depth = 1
        close_re = re.compile(rf"</?{tag}\b")
        while depth > 0:
            mm = close_re.search(html, k)
            if not mm:
                k = len(html)
                break
            is_close = html[mm.start():mm.start() + len(tag) + 2] == f"</{tag}"
            if is_close:
                depth -= 1
            else:
                depth += 1
            k = mm.end()
            if depth == 0:
                gt = html.find(">", k)
                if gt >= 0:
                    k = gt + 1
                break
        pos = k
    return "".join(out)


def strip_noise(block: str) -> str:
    """Bo nhieu: toolbar, 'Dang theo doi', tooltip, nut tai bieu mau, svg.

    Quet can bang the — khong dung regex non-greedy (da tung lam vo heading).
    """
    s = re.sub(r"<svg[\s\S]*?</svg>", "", block)
    s = _remove_element(s, "div", "document-tip")
    s = _remove_element(s, "span", "tooltip-button")
    s = s.replace("Đang theo dõi", "").replace("Tải biểu mẫu", "")
    return s


def balanced_div(html: str, start_marker: str) -> str | None:
    """Lay noi dung tu the mo chua start_marker den </div> can bang."""
    i = html.find(start_marker)
    if i < 0:
        return None
    j = html.find(">", i)
    if j < 0:
        return None
    k = j + 1
    depth = 1
    while depth > 0:
        m = re.search(r"</?div\b", html[k:])
        if not m:
            break
        pos = k + m.start()
        if html[pos:pos + 5] == "</div":
            depth -= 1
        else:
            depth += 1
        k = pos + 5
    return html[j + 1:pos] if depth == 0 else html[j + 1:]


def html_to_md(block: str) -> str:
    """Chuyen khoi HTML than van ban (docitem-*) sang markdown gan chuan."""
    s = strip_noise(block)

    # Chuyen cac khoi docitem-* thanh dong rieng: moi khoi la 1 doan.
    # Giu heading: docitem-2 = Chuong, docitem-5 = Dieu.
    def repl_item(m):
        cls = m.group(1)
        inner = m.group(2)
        txt = html_to_text(inner)
        txt = txt.strip()
        if not txt:
            return "\n"
        if cls == "2":
            return f"\n\n## {txt}\n\n"
        if cls == "5":
            return f"\n\n### {txt}\n\n"
        if cls in ("3",):            # Muc
            return f"\n\n#### {txt}\n\n"
        return f"\n\n{txt}\n\n"

    # docitem la the div mo; quet can bang
    out = []
    pos = 0
    while True:
        m = re.search(r'<div[^>]*class="docitem-(\d+)"[^>]*>', s[pos:])
        if not m:
            out.append(s[pos:])
            break
        out.append(s[pos:pos + m.start()])
        start = pos + m.start()
        end = find_div_end(s, start)
        cls = m.group(1)
        # vi tri ket thuc the mo, tinh theo index tuyet doi trong s
        open_end = pos + m.end()
        if end is None or end < open_end:
            # khong can bang duoc -> lay phan con lai, tranh lap vo han
            inner = s[open_end:]
            end = len(s)
        else:
            inner = s[open_end:end]
        txt = html_to_text(strip_noise(inner)).strip()
        if cls == "2":
            out.append(f"\n\n## {txt}\n\n")
        elif cls == "5":
            out.append(f"\n\n### {txt}\n\n")
        elif cls == "3":
            out.append(f"\n\n#### {txt}\n\n")
        elif txt:
            out.append(f"\n\n{txt}\n\n")
        pos = end if end else len(s)
    body = "".join(out)
    body = body.replace("\r\n", "\n").replace("\r", "\n")

    # Con lai: the thuong
    body = re.sub(r"<br\s*/?>", "\n", body)
    body = re.sub(r"</(p|div|tr|li|h[1-6])>", "\n\n", body)
    body = re.sub(r"<li[^>]*>", "\n- ", body)
    body = re.sub(r"<[^>]+>", "", body)
    body = html_mod.unescape(body)
    body = body.replace("\xa0", " ").replace("\u200b", "")
    # chuan hoa khoang trang
    body = re.sub(r"[ \t]+", " ", body)
    body = re.sub(r"\n[ \t]+", "\n", body)
    body = re.sub(r"\n{3,}", "\n\n", body)
    return body.strip()


def html_to_text(s: str) -> str:
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"</p>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html_mod.unescape(s).replace("\xa0", " ").replace("\u200b", "")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def find_div_end(html: str, start: int) -> int | None:
    j = html.find(">", start)
    if j < 0:
        return None
    k = j + 1
    depth = 1
    while depth > 0:
        m = re.search(r"</?div\b", html[k:])
        if not m:
            return None
        p = k + m.start()
        if html[p:p + 5] == "</div":
            depth -= 1
        else:
            depth += 1
        k = p + 5
        if depth == 0:
            return p
    return None


def parse_meta(page: str) -> dict:
    """Metadata tu bang thong tin cua trang chi tiet luatvietnam.

    Cau truc that: <td><strong>Nhan:</strong></td><td>gia tri</td>
    (nhieu nhan con co tooltip long ben trong td dau).
    """
    clean = re.sub(r"<svg[\s\S]*?</svg>", "", page)

    def cell_text(s: str) -> str:
        s = re.sub(r"<[^>]+>", " ", s)
        s = html_mod.unescape(s).replace("\xa0", " ")
        return re.sub(r"\s+", " ", s).strip()

    # Map nhan -> gia tri: cat theo <strong>...</strong> roi lay td ke tiep.
    fields: dict[str, str] = {}
    for m in re.finditer(r"<strong>([^<]{2,40}:)\s*</strong>", clean):
        label = m.group(1).replace(":", "").strip()
        # tim </td> ket thuc o chua nhan, roi lay td ke tiep
        td_end = clean.find("</td>", m.end())
        if td_end < 0:
            continue
        nxt = clean.find("<td", td_end)
        if nxt < 0:
            continue
        nxt_end = clean.find("</td>", nxt)
        if nxt_end < 0:
            continue
        val = cell_text(clean[nxt:nxt_end])
        # bo gia tri tooltip/placeholder
        if val and val not in fields:
            fields[label] = val

    meta = {
        "so_hieu": fields.get("Số hiệu"),
        "loai": fields.get("Loại văn bản"),
        "nguoi_ky": fields.get("Người ký"),
        "co_quan": fields.get("Cơ quan ban hành"),
        "trich_yeu": fields.get("Trích yếu"),
        "ngay_ban_hanh": fields.get("Ngày ban hành"),
        "ngay_hieu_luc": fields.get("Ngày có hiệu lực") or fields.get("Ngày áp dụng"),
    }
    # Gia tri "Đang cập nhật"/text UI coi nhu khong co
    UI_NOISE = ("đang cập nhật", "tiện ích", "đăng nhập", "đã biết", "vui lòng")
    for k in meta:
        v = (meta[k] or "").strip()
        if not v or v.lower() in ("đang cập nhật", "đang cập nhật."):
            meta[k] = None
        elif any(n in v.lower() for n in UI_NOISE):
            meta[k] = None
    return meta


def parse_date(s: str | None) -> str | None:
    if not s:
        return None
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return None


def title_of(page: str) -> str:
    m = re.search(r"<title>([^<]+)</title>", page)
    t = html_mod.unescape(m.group(1)).strip() if m else ""
    t = re.sub(r"\s*\|\s*LuatVietnam.*$", "", t)
    return t


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=5, help="so van ban xu ly trong 1 lan chay")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--docid", help="chi xu ly 1 docid")
    args = ap.parse_args()

    queue = load_json(QUEUE_FILE, {"entries": []})
    state = load_json(STATE_FILE, {})
    entries = queue.get("entries", [])
    def need_work(e: dict) -> bool:
        """Entry can xu ly: discover / gate chua xong, hoac blocked con luot thu."""
        st, stage = e.get("status"), e.get("stage")
        if st == "done" or st == "gone":
            return False
        # stage=gate nhung file output bi thieu (vd bi xoa tay) -> phai lam lai
        out = e.get("output")
        if stage == "gate":
            if out and (ROOT / out).exists():
                return False        # da co file, chi cho gate
            return True             # mat file -> crawl lai
        if st == "blocked":
            return int(e.get("attempts", 0)) < 3   # thu lai toi da 3 lan
        return st == "queued" and stage == "discover"

    pending = [e for e in entries if need_work(e)]
    if args.docid:
        pending = [e for e in entries if e.get("docid") == args.docid]
    pending = pending[:args.limit]
    if not pending:
        log("Khong co entry nao can xu ly.")
        return 0

    urls: list[str] = []
    for name in SITEMAPS:
        try:
            urls.extend(load_sitemap(name))
        except Exception as e:
            log(f"loi sitemap {name}: {e}")

    ok = fail = 0
    for e in pending:
        so = e.get("so_hieu", "")
        # Backfill: entry da co nguon_url chinh xac tu sitemap -> dung luon.
        url = e.get("nguon_url") or find_url(urls, so)
        if not url:
            log(f"  [skip] {e['docid']} {so}: khong thay URL trong sitemap")
            e["status"] = "blocked"
            e["attempts"] = int(e.get("attempts", 0)) + 1
            e["note"] = "khong thay URL trong sitemap luatvietnam"
            fail += 1
            continue
        try:
            page = fetch(url)
        except Exception as ex:
            log(f"  [err] {so}: {ex}")
            e["attempts"] = int(e.get("attempts", 0)) + 1
            fail += 1
            continue
        time.sleep(DELAY)
        body = balanced_div(page, 'data-role="content-body"')
        if not body:
            log(f"  [skip] {so}: khong co content-body")
            e["status"] = "blocked"
            e["note"] = "khong co content-body"
            fail += 1
            continue
        md = html_to_md(body)
        if len(md) < 500:
            log(f"  [skip] {so}: toan van qua ngan ({len(md)} ky tu)")
            e["status"] = "blocked"
            e["note"] = "toan van qua ngan"
            fail += 1
            continue

        meta = parse_meta(page)
        title = title_of(page)
        ngay = parse_date(meta.get("ngay_ban_hanh"))
        # group: lay tu thu muc hien co neu trung so hieu, neu khong -> chua-phan-loai
        group = group_from_url(url) or guess_group(so)
        slug = norm_slug(so)
        out = ROOT / "van-ban" / group / f"{slug}.md"

        if args.dry_run:
            log(f"  [dry] {so} -> {out.relative_to(ROOT)} ({len(md)} ky tu)")
            e["status"] = "done"
            e["stage"] = "done"
            ok += 1
            continue

        out.parent.mkdir(parents=True, exist_ok=True)
        if out.exists():
            log(f"  [skip] {so}: file da ton tai ({out.relative_to(ROOT)})")
            e["status"] = "done"
            e["stage"] = "done"
            e["last_crawl"] = datetime.now().isoformat(timespec="seconds")
            ok += 1
            continue

        def q(v: str) -> str:
            """YAML double-quoted string an toan."""
            return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ") + '"'

        fm = [
            "---",
            "layout: vanban",
            "title: " + q(title),
            f"date: {ngay}" if ngay else f"date: {today()}",
            f"modified: {today()}",
            f"group: {group}",
            "so_hieu: " + q(normalize_code(so)),
            "docid: " + q(e["docid"] or so),
            "source: luatvietnam.vn",
            "nguon_url: " + q(url),
            "phuong_phap_so_hoa: text-layer (luatvietnam.vn HTML, data-role=content-body)",
        ]
        if meta.get("loai"):
            fm.append("loai_van_ban: " + q(meta["loai"]))
        if meta.get("ngay_ban_hanh"):
            fm.append("ngay_ban_hanh: " + q(meta["ngay_ban_hanh"]))
        if meta.get("ngay_hieu_luc"):
            fm.append("ngay_hieu_luc: " + q(meta["ngay_hieu_luc"]))
        if meta.get("nguoi_ky"):
            fm.append("nguoi_ky: " + q(meta["nguoi_ky"]))
        if meta.get("co_quan"):
            fm.append("co_quan_ban_hanh: " + q(meta["co_quan"]))
        if meta.get("trich_yeu"):
            fm.append("trich_yeu: " + q(meta["trich_yeu"][:400]))
        fm.append("tags:")
        if meta.get("loai"):
            fm.append("  - " + meta["loai"])
        if meta.get("co_quan"):
            fm.append("  - " + meta["co_quan"])
        fm.append("---")
        out.write_text("\n".join(fm) + "\n\n" + md + "\n", encoding="utf-8")

        e["stage"] = "gate"
        e["status"] = "queued"
        e["last_crawl"] = datetime.now().isoformat(timespec="seconds")
        e["output"] = str(out.relative_to(ROOT))
        ok += 1
        log(f"  [ok] {so} -> {out.relative_to(ROOT)} ({len(md)} ky tu)")

    if not args.dry_run:
        queue["entries"] = entries
        state["last_success"] = datetime.now().isoformat(timespec="seconds")
        state["totals"] = {**state.get("totals", {}), "fulltext_ok": ok, "fulltext_fail": fail}
        AUTOMATION.mkdir(parents=True, exist_ok=True)
        QUEUE_FILE.write_text(json.dumps(queue, ensure_ascii=False, indent=1), encoding="utf-8")
        STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    log(f"Xong: ok={ok} fail={fail}")
    return 0 if fail == 0 else 1


def today() -> str:
    return date.today().isoformat()


# Category slug tren luatvietnam -> thu muc group trong van-ban/.
# Chi dung khi thu muc dich ton tai (18/20 khop; chinh-sach, thong-tin -> chua-phan-loai).
CATEGORY_GROUPS = {
    "hanh-chinh": "hanh-chinh", "tai-chinh": "tai-chinh", "dat-dai": "dat-dai",
    "giao-duc": "giao-duc", "dau-tu": "dau-tu", "y-te": "y-te",
    "tai-nguyen": "tai-nguyen", "lao-dong": "lao-dong", "thue": "thue",
    "xay-dung": "xay-dung", "khoa-hoc": "khoa-hoc", "co-cau-to-chuc": "co-cau-to-chuc",
    "cong-nghiep": "cong-nghiep", "nong-nghiep": "nong-nghiep",
    "xuat-nhap-khau": "xuat-nhap-khau", "giao-thong": "giao-thong",
    "van-hoa": "van-hoa", "tu-phap": "tu-phap",
}


def group_from_url(url: str) -> str | None:
    """Lay category tu URL luatvietnam: /<category>/<slug>-<id>-d1.html."""
    m = re.search(r"luatvietnam\.vn/([a-z0-9-]+)/", url)
    if not m:
        return None
    cat = m.group(1)
    g = CATEGORY_GROUPS.get(cat)
    return g if g and (ROOT / "van-ban" / g).is_dir() else None


def guess_group(so: str) -> str:
    """Doan nhom tu so hieu; neon khong ro -> chua-phan-loai."""
    low = so.lower()
    if "btc" in low or "tai chinh" in low:
        return "tai-chinh"
    if "bca" in low or "cong an" in low:
        return "an-ninh-quoc-gia"
    if "bgddt" in low or "giao duc" in low:
        return "giao-duc"
    if "byt" in low or "y te" in low:
        return "y-te"
    if "bxd" in low or "xay dung" in low:
        return "xay-dung"
    if "bnv" in low or "noi vu" in low:
        return "noi-vu"
    if "btp" in low or "tu phap" in low:
        return "tu-phap"
    if "bct" in low or "cong thuong" in low:
        return "cong-thuong"
    if "bnn" in low or "nong nghiep" in low:
        return "nong-nghiep"
    if "ttg" in low or "chinh phu" in low:
        return "chinh-phu"
    return "chua-phan-loai"


if __name__ == "__main__":
    sys.exit(main())
