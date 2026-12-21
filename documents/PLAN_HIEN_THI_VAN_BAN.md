# PLAN_HIEN_THI_VAN_BAN.md — Phương án hiển thị văn bản pháp luật

**Ngày**: 2026-12-21 (cập nhật sau PR #289)
**Người yêu cầu**: Sếp
**Trang được nêu**: https://docs.diepxuan.com/van-ban/dan-so-gia-dinh-tre-em-binh-dang-gioi/
**Liên quan**: `PLAN_CRAWL_LEGAL_AUTOMATION.md`, `OCR_QUALITY_GATE.md`, `LEGISLATION_TRACKING.md`

> **Trạng thái**: 4 quyết định của Sếp (2026-12-18) **đã triển khai** trong PR #289
> (merge `9db9a007`). Tài liệu này cập nhật lại trạng thái, số liệu và phần còn
> thiếu so với phương án ban đầu.

---

## 1. Vấn đề (đã xử lý)

Sếp mở `/van-ban/dan-so-gia-dinh-tre-em-binh-dang-gioi/` và thấy **đây không phải văn
bản pháp luật**. Kiểm tra xác nhận: đây là **trang đề mục của Bộ Pháp điển** (Bộ Tư
pháp tổng hợp theo chủ đề), không phải một văn bản pháp luật duy nhất.

### Bằng chứng

| Kiểm tra | Kết quả |
|---|---|
| Front matter | `Loại văn bản: Trang tổng hợp`; Số hiệu / Người ký / Ngày ban hành = `-` |
| Nội dung | `## Danh sách điều khoản` với **737 heading mã MAPC** (`08001000000000001000`) |
| Tiêu đề điều | `Điều 8.1.LQ.1. Trẻ em` — không có số hiệu văn bản |
| Toàn văn | **Không có ở trang gốc** — 121 dòng bị cắt `...`; toàn văn nằm ở trang con |
| Trích dẫn | Trang gốc 0 trích dẫn; trang con `tre-em` 376 trích dẫn / 113 "Luật số" |

Nội dung thực chất là **chỉ mục**: trang gốc có **689 điều** trích từ **687 nguồn**;
nhóm `dan-so-…` có **76 văn bản nguồn** khác nhau (theo số hiệu, gộp cả 4 trang con).

### 3 loại nội dung từng trộn trong `van-ban/`

| Loại | Số lượng | Dung lượng | Hiển thị đúng? |
|---|---|---|---|
| Văn bản pháp luật thật | 440 (lúc viết) | 28 MB | đúng — có toàn văn Điều/Chương |
| Trang đề mục pháp điển (root) | 42 | 14 MB | đã tách sang `/phap-dien/` |
| Trang đề mục con pháp điển | 214 | 118 MB | đã tách sang `/phap-dien/` |
| Khác (page, document, thiếu layout) | 87 | 4 MB | — |

Lúc viết: `van-ban/` 783 file, 164 MB — **80% dung lượng là pháp điển** (256 file, 132 MB).

---

## 2. Quy trình crawl → lưu PDF → OCR → build → hiển thị

### 2.1. Quy trình hiện tại (sau PR #289)

```
vanban.chinhphu.vn (listing)
  → crawl_discover.py    → automation/crawl/queue.json (docid, số hiệu)
  → crawl_fulltext.py    → luatvietnam.vn content-body → van-ban/<nhóm>/<so>.md
  → crawl_pdf.py         → tìm link PDF (datafiles.chinhphu.vn), XÁC THỰC tiêu đề
  → pdf_release_upload.py→ upload GitHub Releases (tag vanban-pdf)
  → ocr_fallback.py      → pdftotext / pdftoppm+tesseract cho văn bản STUB
  → ocr_quality_gate_scan.py
  → node scripts/build.mjs → docs/*.html
  → node scripts/check.mjs
  → PR + auto merge (legal-sync.yml, cron 3h)
```

### 2.2. Lỗ hổng ban đầu — trạng thái hiện tại

| Bước | Lúc viết plan | Hiện tại |
|---|---|---|
| **Lưu PDF** | Không có; 12 file có `pdf_url` | **Đã làm** — 31 file `pdf_url`, 30 file `pdf_release`; Release `vanban-pdf` 30 asset |
| **OCR PDF → văn bản** | Không có trong workflow; `ocr_pdf.py` không được gọi | **Đã làm** — `ocr_fallback.py` (pdftotext trước; <300 ký tự/trang → pdftoppm 200 DPI + tesseract vie), tự chạy OCR gate trước khi ghi; đã nối `legal-sync.yml` |
| **Đối chiếu metadata gốc** | Không có | **Chưa** — `crawl_pdf.py` chỉ xác thực tiêu đề detail chứa số hiệu |
| **Hiển thị metadata** | Không render | **Đã làm** — bảng `.dx-meta-table`; 187 trang |
| **Phân biệt loại nội dung** | Không có | **Đã làm** — tách `/phap-dien/`, badge "Đây là trang đề mục Bộ Pháp điển", bỏ mã MAPC khỏi heading |

### 2.3. Đặc điểm nguồn PDF (đo thực tế)

| Mẫu | Trang | Text layer | Cần OCR? |
|---|---|---|---|
| 179/2026/TT-BTC | 77 | 330 ký tự (chỉ chữ ký số) | Có |
| 356/2026/NĐ-CP | 4 | 232 ký tự | Có |
| 2430/QĐ-TTg | 2 | 230 ký tự | Có |

⇒ PDF **scan-only**, cần OCR. Chi phí đo (2026-12-21): **~2,8 s/trang** ở 150 DPI
1 tiến trình; 4 worker + `OMP_THREAD_LIMIT=1`: ~0,81 s/trang; **không ép thread
limit: 11,3 s/trang**. Code đã ship (`ocr_fallback.py`) chạy **200 DPI tuần tự**:
đo **~3,5 s/trang** ⇒ văn bản 77 trang ≈ **4,5 phút** (không phải ~50 giây).

Kích thước PDF: 5 PDF hiện có 0,63–15,8 MB, trung bình **3,8 MB** (mẫu nhỏ).

---

## 3. Phương án — đã thực thi

### 3.1. Nguyên tắc

1. **Không trộn** văn bản pháp luật thật với trang đề mục pháp điển — dùng URL khác nhau.
2. **Toàn văn** lấy từ luatvietnam (text sạch) làm chính, **PDF ký số** làm đối chiếu.
3. **PDF lưu ngoài git** (GitHub Releases), OCR chỉ là fallback khi nguồn text không có.
4. **Metadata hiển thị** trên trang — không nằm chết trong front matter.

### 3.2. Tách 2 loại nội dung thành 2 URL space (ĐÃ LÀM)

| Loại | URL | Nguồn |
|---|---|---|
| Văn bản pháp luật | `/van-ban/<nhóm>/<slug>/` (giữ nguyên) | text + PDF ký số |
| Bộ Pháp điển (đề mục) | `/phap-dien/<chủ đề>/` | JSON pháp điển |

- 256 trang (42 đề mục + 214 đề mục con) đã chuyển sang `phap-dien/`.
- URL cũ: **228 trang redirect meta-refresh** (canonical + `noindex, follow`) — GitHub
  Pages tĩnh **không tạo được 301**; 28 URL cũ vẫn là trang nhóm văn bản thật nên giữ.
- `src/data/redirects.json`: 256 map cũ→mới (`scripts/gen_redirects.py`).
- 0 trang pháp điển còn trong `van-ban/`.

### 3.3. Hiển thị văn bản pháp luật (ĐÃ LÀM một phần)

- Bảng metadata từ front matter: `so_hieu`, `loai_van_ban`, `co_quan_ban_hanh`,
  `nguoi_ky`, `chuc_danh_nguoi_ky`, `ngay_ban_hanh`, `ngay_hieu_luc`, `trang_thai`,
  `linh_vuc`, `trich_yeu`, `ngon_ngu`, `thay_the` (alias `sohieu`, `ngaybanhanh`, …).
- Nút **"Tải PDF gốc (bản ký số)"** khi có `pdf_url` / `pdf_release`.
- Bỏ qua trang đã có bảng `THÔNG TIN VĂN BẢN` trong thân bài để tránh trùng.
- Trang đề mục: **bỏ mã MAPC thô** khỏi heading, giữ tiêu đề `Chương`/`Điều`.

**Còn thiếu so với phương án ban đầu:**

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| TOC tự động | Chưa | 0 trang có `dx-toc` |
| Breadcrumb | Chưa | 0 occurrence `breadcrumb` |
| Badge loại + cơ quan | Chưa | hiển thị bằng 2 dòng trong bảng metadata |
| Ẩn dòng cắt `...` | Chưa | 121 dòng ở trang gốc; 138/256 trang pháp điển còn `...` |
| Link từng điều → văn bản gốc | Chưa đủ | chỉ 19/256 trang pháp điển có link `/van-ban/...` |
| Row "Nguồn" trong bảng | Chưa | `nguon_url` 44 file chưa render |
| Đối chiếu metadata PDF vs luatvietnam | Chưa | script chưa có |
| Page-coverage gate | Chưa | gate không đếm số trang |

### 3.4. Quy trình crawl → lưu PDF → OCR (ĐÃ LÀM)

```
1. Discovery              vanban.chinhphu.vn → queue (docid, số hiệu)
2. Tìm + tải PDF          datafiles.chinhphu.vn → tmp/pdf-cache/ (gitignored)
3. Phân loại text layer   pdftotext: ≥300 ký tự/trang → dùng text
                          <300 → OCR (pdftoppm 200 DPI + tesseract vie)
4. Xác thực PDF           tiêu đề trang detail phải chứa số hiệu văn bản
5. Lưu PDF                GitHub Releases (tag vanban-pdf)
6. Gate                   OCR gate (tự chạy trước khi ghi file OCR)
7. Build + hiển thị       metadata table + nút PDF
```

### 3.5. Lưu PDF ở đâu (ĐÃ QUYẾT)

| Option | Lưu PDF | Ưu | Nhược |
|---|---|---|---|
| **A. Release asset** (đã chọn) | GitHub Releases (tag `vanban-pdf`) | Miễn phí, link ổn định, không phình git | cần workflow upload |
| B. Cloudflare R2/S3 | CDN riêng | nhanh, CDN | cần cấu hình + tiền |
| ~~C. Commit vào repo~~ | `van-ban/pdf/` | đơn giản | **KHÔNG** — repo đã phình |

### 3.6. Số liệu hiện tại (2026-12-21)

| Thông số | Giá trị |
|---|---|
| `van-ban/` | 563 file `.md`, 120 MB |
| `phap-dien/` | 256 file `.md`, 39 MB |
| `docs/` | 59 MB, 1159 file `.html` |
| `.git` | 540 MB |
| Trang `/phap-dien/` | 257 `.html` |
| `dx-meta-table` | 187 trang |
| `dx-pdf-link` | 30 trang |
| redirect meta-refresh | 228 trang |
| Release `vanban-pdf` | 30 asset |
| Link gãy toàn site | 86 |
| Stub cần OCR | 1 |

---

## 4. Thứ tự thực hiện — trạng thái

| Phase | Việc | Trạng thái |
|---|---|---|
| **P0** | Bảng metadata vào trang chi tiết | **Xong** (PR #289) |
| **P0** | Tách/đánh dấu 256 trang pháp điển | **Xong** |
| **P1** | Bỏ mã MAPC thô | **Xong** |
| **P1** | Tải PDF → Releases, ghi `pdf_url` | **Xong** (31 file) |
| **P1** | OCR fallback vào workflow | **Xong** |
| **P2** | Đối chiếu metadata PDF vs luatvietnam | **Chưa** |
| **P2** | TOC / breadcrumb | **Chưa** |
| **P3** | URL `/phap-dien/` + redirect | **Xong** (meta-refresh, không 301) |

---

## 5. Cần Sếp quyết (đã trả lời 2026-12-18)

1. **Đổi URL** pháp điển → `/phap-dien/`: **Sếp quyết chuyển hẳn** (đã làm).
2. **Lưu PDF**: **GitHub Releases** (đã làm).
3. **OCR fallback**: **bật** (đã làm).
4. **Mức can thiệp**: **chuyển hẳn 256 trang** ra khỏi `van-ban/` (đã làm).

---

## 6. Còn hở sau khi triển khai (đề xuất ưu tiên)

| # | Việc | Vì sao | Mức |
|---|---|---|---|
| 1 | `transformPhapdien()` đang hạ **29.723 heading** `Điều` thành đoạn văn khi tiêu đề >160 ký tự hoặc endsWith `...` → nên giữ heading `Điều` bất kể độ dài | mất cấu trúc lớn nhất; 76.362 `<p>Điều X.Y.` trong HTML | cao |
| 2 | `hasBodyTable` so khớp `THÔNG TIN VĂN BẢN` phân biệt hoa/thường → **20 trang trùng 2 bảng** | sửa regex `/thông tin văn bản/i` | trung bình |
| 3 | Key legacy `pdf_goc`/`nguon_pdf`/`pdf` không sinh nút PDF → **26 file** | thêm alias vào `pdfLinkBlock` | trung bình |
| 4 | Field gạch nối (`so-hieu`, `ngay-ban-hanh`, `nguoi-ky`…) không nằm trong alias → **42 file** mất field; 21 trang không có bảng nào | thêm alias + row "Nguồn" | trung bình |
| 5 | Link tương đối trong 42 trang đề mục gốc **lặp thư mục** → **64 link gãy** | sinh link tuyệt đối `/phap-dien/...` | trung bình |
| 6 | Workflow **7 chỗ `|| true`** che lỗi PDF/OCR/Release; `pdf_release_upload.py` luôn return 0; gate chỉ quét `van-ban/`, không quét `phap-dien/` | bỏ/log rõ; thêm `phap-dien` vào gate | trung bình |
| 7 | `crawl_pdf.py`: 346 văn bản chưa có `pdf_url`; 15/20 lần no-pdf/mismatch do docid rác; không lưu trạng thái no-pdf | đánh dấu/skip docid rác, lưu trạng thái | trung bình |
| 8 | Release có **7 asset mồ côi** (30 asset vs 23 tham chiếu) | đồng bộ lại | thấp |
| 9 | OCR fallback bỏ sót 1 STUB thật (`nghi-quyet-291-2026-nq-tpqh16`, `status: STUB`, không pdf_url) | thêm PDF cho văn bản này | thấp |
| 10 | Ẩn `...`, link điều → văn bản gốc, TOC/breadcrumb | phần plan P2/P3 còn thiếu | trung bình |
