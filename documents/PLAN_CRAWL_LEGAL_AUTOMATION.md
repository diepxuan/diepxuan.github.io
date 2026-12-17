# PLAN_CRAWL_LEGAL_AUTOMATION.md

**Trạng thái**: Phase 1-4 XONG và đã chạy thật; backfill XONG; Phase 5 còn mở
**Ngày**: 2026-12-18
**Liên quan**: `TASK_CRAWL_LEGAL_AUTOMATION.md`, `OCR_QUALITY_GATE.md`

---

## 1. Hiện trạng

| Hạng mục | Trạng thái |
|---|---|
| Site HTML tĩnh (src → docs) | XONG — PR #273, Pages chuyển sang `/docs` |
| Scripts portable (bỏ /tmp) | XONG — PR #272 |
| Discovery vanban.chinhphu.vn | XONG — `scripts/crawl_discover.py` |
| Toàn văn luatvietnam.vn | XONG — `scripts/crawl_fulltext.py` |
| Workflow legal-sync | XONG — chạy thật 2 lần, không lỗi |
| Gate site (node check.mjs) | XONG — 11 kiểm tra |
| Gate OCR fail-fast | XONG — truyền file không phải .md → exit 2 |
| 2 workflow cũ | XONG — đã xoá (PR #277) |
| Jekyll files | XONG — đã xoá `_layouts/`, `_includes/`, `_config.yml`, `pages/`, `index.md` |
| Chạy thật trọn vòng | XONG — PR #278, #282: crawl, gate PASS, build, tự merge |
| Backfill từ sitemap | XONG — PR #281: `--backfill`, nhặt 37 văn bản thiếu |

## 2. Kiến trúc đã chốt

### Nguồn

| Tầng | Nguồn | Lấy gì |
|---|---|---|
| Discovery | vanban.chinhphu.vn | docid, số hiệu, ngày ban hành |
| Toàn văn | luatvietnam.vn | HTML `data-role="content-body"` |
| Xác thực | datafiles.chinhphu.vn | PDF chữ ký số (đối chiếu) |

Lý do không dùng OCR làm nguồn chính: 93% PDF là scan, OCR CER 1,05% nhưng sai
đúng số hiệu/chương, gate hiện chỉ bắt 22% lỗi. Luatvietnam có text sạch.

### Pipeline

```
discovery → fulltext → gate OCR → build site → gate site → PR → merge
```

Cron `0 */3 * * *`, concurrency `legal-sync` (cancel-in-progress: false),
timeout 240 phút.

## 3. Đã làm (Phase 1–3)

### Phase 1 — Discovery
- `scripts/crawl_discover.py`: đọc listing, khớp số hiệu với `van-ban/`, ghi
  `automation/crawl/{queue,state}.json`.
- Kết quả thực: 50 văn bản mới nhặt từ trang đầu, 42 chưa xử lý.

### Phase 2 — Toàn văn
- `scripts/crawl_fulltext.py`: tìm URL theo số hiệu trong sitemap luatvietnam,
  parse content-body, chuyển markdown (## Chương, ### Điều), ghi `van-ban/`.
- Kết quả thực: 6 văn bản, 0 issue gate.

### Phase 3 — Workflow
- `.github/workflows/legal-sync.yml`: chạy thật 2 lần đều success.
- Sửa 2 lỗi thật:
  1. Workflow tạo PR rỗng (chỉ có `state.json`) → chỉ tạo PR khi có thay đổi
     `van-ban/` hoặc `documents/` (PR #276).
  2. Gate OCR nhận file không phải `.md` thì âm thầm quét toàn kho → fail-fast exit 2.

## 4. Việc tiếp theo

### Phase 4 — Dọn dẹp (XONG, PR #277)
- Xoá 2 workflow cũ: `crawl-legal-documents.yml`, `generate-vanban.yml`.
- Xoá Jekyll: `_layouts/`, `_includes/`, `_config.yml`, `pages/`, `index.md`.
- Cập nhật README sang kiến trúc HTML tĩnh.
- Sửa `scripts/check.mjs` bỏ tham chiếu `pages/`.

### Kết quả chạy thật (run 50121703534, mode=auto, limit=4)
- Crawl 4 văn bản: 440/NĐ-CP, 179/TT-BTC, 439/NĐ-CP, 81/TT-BNNMT — tất cả gate PASS.
- Build 762 trang → check PASS → tạo PR #278 → tự merge.
- Nội dung mới sống trên site: 200 `/van-ban/tai-chinh/179-2026-tt-btc.html`,
  `/van-ban/xuat-nhap-khau/439-2026-nd-cp.html`, `/van-ban/nong-nghiep/81-2026-tt-bnnmt.html`.

### Phase 5 — Hoàn thiện gate
- Bổ sung gate: kiểm số hiệu trong body vs front matter, page-coverage,
  corpus-diff (không mất >2% văn bản).
- Baseline nợ hiện tại: 410 file thiếu field, 36 nhóm trùng số hiệu
  (xem `scripts/premerge_check.py`) — task riêng.

### Phase 6 — Backfill (XONG một phần, PR #281)
- `crawl_discover.py --backfill`: đọc `sitemap_document1..5`, trích số hiệu từ
  URL, bỏ trùng stem file và queue. Lần đầu nhặt 37 văn bản.
- `crawl_fulltext.py`: dùng `nguon_url` của entry backfill.
- Sửa lỗi ký tự Cyrillic `Р` (U+0420) trong số hiệu từ vanban.chinhphu.vn —
  chuẩn hoá ở `norm_slug`, discovery, `so_hieu` front matter.

**Còn**: sitemap `documentN` có 385 file (mỗi file 1000 URL). Hiện mới tải 5
file (517 URL `-d1`). Cần tăng phạm vi để phủ hết backlog.

### Kết quả cuối (2026-12-18)

| Chỉ số | Trước | Sau |
|---|---|---|
| Văn bản `van-ban/` | 745 | 774 |
| Trang HTML | 758 | 792 |
| Workflow crawl hoạt động | 0 | 1 (`legal-sync`, cron 3h) |
| Workflow chết còn file | 2 | 0 |
| Jekyll artifacts | 6 mục | 0 |
| Queue | — | 87 entry (29 đã crawl, 57 chờ) |

## 5. Rủi ro còn mở

| Rủi ro | Mức | Ghi chú |
|---|---|---|
| luatvietnam đổi DOM | Trung bình | Selector `data-role="content-body"`; cần health check |
| Cloudflare chặn UA | Trung bình | Cần Chrome UA đầy đủ; `Mozilla/5.0` bị 403 |
| Sitemap không phủ VB mới | Thấp | Lần chạy sau tự nhặt; 2 entry blocked hiện tại |
| 2 workflow cũ còn file | Thấp | Đã disabled; xoá ở Phase 4 |
| Rate limit | Chưa thấy | Đã đo 100 request liên tiếp OK; vẫn delay 1s |

## 6. Cách chạy tay

```bash
python3 scripts/crawl_discover.py              # discovery
python3 scripts/crawl_fulltext.py --limit 5    # lấy 5 văn bản
python3 scripts/ocr_quality_gate_scan.py <file>   # gate 1 file
node scripts/build.mjs                          # build site
node scripts/check.mjs                          # gate site
```

GitHub Actions: `gh workflow run legal-sync.yml -f mode=auto -f limit=5`.
Mode `dry-run` không tạo PR; mode `discover` chỉ chạy discovery.
