# TASK_CRAWL_LEGAL_AUTOMATION.md

**Trạng thái**: ĐÃ DUYỆT — thực thi
**Loại**: Task thiết kế hệ thống crawl văn bản pháp luật tự động
**Ngày tạo**: 2026-12-17
**Nguồn phân tích**: 5 đệ (hướng 1-5), báo cáo đo thực nghiệm 2026-12-17
**Liên quan**: `documents/OCR_QUALITY_GATE.md`, `documents/LEGISLATION_TRACKING.md`, `HEARTBEAT.md` mục 2

---

## 1. Mục tiêu

Xây hệ thống crawl văn bản pháp luật chạy hoàn toàn trên **GitHub Actions**, tự động
phát hiện văn bản mới → lấy toàn văn → qua gate chất lượng → tự tạo và merge PR.

Bối cảnh: automation đang chết hoàn toàn (2 workflow disabled, trỏ script đã xoá).
Kho hiện 745 file, 2026 có 1544 văn bản QPPL mà ~64% chưa có trong tracking.

## 2. Kết luận từ 5 hướng phân tích

| Hướng | Nguồn | Kết luận |
|---|---|---|
| 1 | vanban.chinhphu.vn HTML | **Nguồn CHÍNH cho discovery/metadata.** HTML tĩnh, 50 hàng/trang, phân trang POST back, KHÔNG có toàn văn |
| 2 | PDF chữ ký + OCR | 93% PDF scan-only. OCR 150 DPI CER 1,05% nhưng sai số hiệu/Chương. Gate hiện bắt chỉ 22% lỗi |
| 3 | luatvietnam.vn | Nguồn phụ, đối chiếu. Báo cáo đang hoàn tất |
| 4 | vbpl / API / dữ liệu mở | **vbpl có toàn văn HTML** nhưng gateway bị geo-block IP ngoài VN. `vbpl.vn` HTML toàn cầu 200 |
| 5 | everon/dreamland | Queue + chunk + state + gate-before-PR. Page-budget cho file 839 trang |

### Điểm quyết định

**Nguồn toàn văn**: `vbpl.vn` HTML (toàn cầu 200) thay vì OCR PDF.
- Có `documentContent.content` ngay trong HTML trang chi tiết
- 1 văn bản = 1 id, không cần map docid
- Đã kiểm chứng lấp được thiếu hụt: 312→21 Điều (kho có 17), 315→22 (17), 317→34 (9), 316→4 (1)

**Geo-block**: gateway `vbpl-bientap-gateway.moj.gov.vn` chỉ IP VN. `vbpl.vn` HTML
toàn cầu 200 ⇒ **GHA dùng HTML**, không dùng gateway.

**UA**: `vbpl.vn` WAF chặn theo fingerprint UA rất chặt — `Mozilla/5.0` → 200,
`Chrome/122.0.0.0 Safari/537.36` → 403. Phải dùng đúng UA, có backoff.

**Toàn văn OCR**: vẫn cần cho văn bản chưa có trên vbpl hoặc khi cần đối chiếu PDF gốc.
Dùng sau cùng, qua gate nghiêm.

## 3. Kiến trúc

### 3.1. Nguồn

| Tầng | Nguồn | Lấy gì | Tần suất |
|---|---|---|---|
| Discovery | vanban.chinhphu.vn | docid, số hiệu, ngày, trích yếu, link PDF | 1 lần/2h |
| Metadata | vanban.chinhphu.vn detail | ngày hiệu lực, người ký, cơ quan | khi có văn bản mới |
| Toàn văn | vbpl.vn HTML | nội dung HTML | khi có văn bản mới |
| Đối chiếu | datafiles.chinhphu.vn PDF | kiểm số hiệu, Điều, Chương | khi toàn văn bất thường |

### 3.2. Queue + state

`automation/crawl/queue.json` — **ngoài** `van-ban/` và `documents/`:
```json
{
  "schema_version": 1,
  "window": { "from_date": "...", "to_date": "..." },
  "entries": [
    { "docid": "219465", "so_hieu": "356/2026/NĐ-CP", "title": "...",
      "pdf_url": "...", "stage": "discover|metadata|fulltext|gate|done",
      "status": "queued|done|gone|stub|blocked", "attempts": 0,
      "last_crawl": null, "issue_date": "..." }
  ]
}
```

`automation/crawl/state.json`:
```json
{ "last_poll_at": "...", "seen_docids": [], "totals": {}, "last_success": "..." }
```

### 3.3. Chunking

- Discovery: 1 trang listing (50 hàng) + tối đa 10 detail — rất rẻ
- Fulltext: **≤10 văn bản VÀ ≤600 trang/tick**
- File >500 trang: page-cursor, trải nhiều tick
- Everon dùng 60 SP/tick vì 95s/SP; pháp luật phải hiệu chuẩn theo **trang**

### 3.4. Workflow

```
.github/workflows/legal-sync.yml
on: schedule cron '0 */3 * * *' + workflow_dispatch (mode: discover/queue/last_chunk/full_scan)
concurrency: group: legal-sync, cancel-in-progress: false
timeout: 240 phút
steps:
  1. checkout main
  2. python scripts/crawl_discover.py      # discovery
  3. python scripts/crawl_fulltext.py      # lấy toàn văn từ vbpl
  4. python scripts/ocr_quality_gate_scan.py  # gate
  5. node scripts/build.mjs                # build HTML tĩnh
  6. node scripts/check.mjs                # gate site
  7. gh pr create + auto merge
```

### 3.5. Tự động tạo PR + merge

Sếp đã cấp quyền tạo PR, merge tự động cho task này. Cây quyết định:
```
gate PASS?  →  không: KHÔNG tạo PR, ghi tracking, dừng
                 có:  tạo branch crawl/legal-<run_id>
                      commit
                      gh pr create
                      chờ CI check (tối đa 15 phút)
                      gh pr merge --merge --delete-branch
```

Nếu CI fail → không merge, để PR mở cho Sếp xem.

## 4. Gate chất lượng (5 lớp)

1. **Schema** — front matter đủ field (đã có `premerge_check.py`)
2. **OCR** — `ocr_quality_gate_scan.py` + bổ sung: kiểm số hiệu, Chương liên tục,
   Điều không thiếu/trùng, page-coverage
3. **Corpus diff** — không được mất >2% văn bản; không file nào giảm >30%
4. **Provenance** — có docid, source, pdf_url, phương pháp (`text-layer`|`ocr`)
5. **Site** — `node scripts/check.mjs` (build tất định, link, Liquid sót)

## 5. Thứ tự thực hiện

1. `scripts/crawl_discover.py` — discovery từ vanban.chinhphu.vn, ghi queue
2. `.github/workflows/legal-sync.yml` — workflow mới
3. `scripts/crawl_fulltext.py` — lấy toàn văn từ vbpl HTML
4. Gate mở rộng
5. Tắt 2 workflow cũ (đã disabled)
6. Test bằng workflow_dispatch với 1 văn bản
7. Bật cron

## 6. Rủi ro

| Rủi ro | Mức | Xử lý |
|---|---|---|
| vbpl.vn đổi WAF/UA | Trung bình | có fallback vanban + OCR |
| Next-Action id xoay vòng | Cao | dùng HTML thay vì action |
| Geo-block gateway | Cao | dùng HTML, không dùng gateway |
| OCR sai nghĩa | Nghiêm trọng | dùng vbpl text trước, OCR chỉ cho trường hợp chưa có |
| SOUL §5 cấm push main | — | Sếp đã cấp quyền tự merge trong goal này |
| Runner timeout | Trung bình | page-budget, timeout 240 phút |
| Repo phình | Trung bình | docs/ 57MB, chấp nhận như everon/dreamland |

## 7. Chưa xác minh

- Rate limit vbpl khi chạy nhiều giờ
- Ngày filter trong POST form vanban (chưa tìm ra field)
- Con số "3000 trang/văn bản" — lớn nhất đo được là 839 trang
- "50 văn bản/tuần" — đo thực tế ~25–35
