# PLAN_HIEN_THI_VAN_BAN.md — Phương án hiển thị văn bản pháp luật

**Ngày**: 2026-12-18
**Người yêu cầu**: Sếp
**Trang được nêu**: https://docs.diepxuan.com/van-ban/dan-so-gia-dinh-tre-em-binh-dang-gioi/
**Liên quan**: `PLAN_CRAWL_LEGAL_AUTOMATION.md`, `OCR_QUALITY_GATE.md`, `LEGISLATION_TRACKING.md`

---

## 1. Vấn đề

Sếp mở `/van-ban/dan-so-gia-dinh-tre-em-binh-dang-gioi/` và thấy **đây không phải văn bản pháp luật**.
Kiểm tra xác nhận: đây là **trang đề mục của Bộ Pháp điển** (do Bộ Tư pháp tổng hợp theo chủ đề),
không phải một văn bản pháp luật duy nhất.

### Bằng chứng

| Kiểm tra | Kết quả |
|---|---|
| Front matter | `Loại văn bản: Trang tổng hợp`; Số hiệu / Người ký / Ngày ban hành = `-` |
| Nội dung | `## Danh sách điều khoản` với **737 heading mã MAPC** (`08001000000000001000`) |
| Tiêu đề điều | `Điều 8.1.LQ.1. Trẻ em` — không có số hiệu văn bản |
| Toàn văn | **Không có** — chỉ tiêu đề/tóm tắt; 121 dòng bị cắt `...` |
| Footer trang | `Nguồn: Cổng thông tin điện tử Chính phủ` (không phải nguồn pháp điển) |

Nội dung thực chất là **chỉ mục**: 80 văn bản trích dẫn khác nhau được xếp theo chủ đề
"trẻ em", "bình đẳng giới"... Mỗi `Điều 8.1.LQ.1` là **Điều 1 của Luật 102/2016/QH13**
được trích vào pháp điển — không phải Điều 1 của một văn bản riêng.

### 3 loại nội dung đang trộn trong `van-ban/`

| Loại | Số lượng | Dung lượng | Hiển thị đúng? |
|---|---|---|---|
| **Văn bản pháp luật thật** (`layout: vanban`) | 440 | 28 MB | đúng — có toàn văn Điều/Chương |
| **Trang đề mục pháp điển** (`## Danh sách điều khoản`) | 42 (root) | 14 MB | **SAI — trông như văn bản** |
| **Trang đề mục con pháp điển** | 214 | 118 MB | **SAI — trông như văn bản** |
| Khác (page, document, thiếu layout) | 87 | 4 MB | — |

Tổng `van-ban/`: 783 file, 164 MB — **80% dung lượng là pháp điển** (256 file, 132 MB).

---

## 2. Kiểm tra lại quá trình crawl → lưu → build → hiển thị

### 2.1. Quy trình hiện tại (đã chạy)

```
vanban.chinhphu.vn (listing)
  → crawl_discover.py    → automation/crawl/queue.json (docid, số hiệu)
  → crawl_fulltext.py    → luatvietnam.vn content-body → van-ban/<group>/<so>.md
  → ocr_quality_gate_scan.py
  → node scripts/build.mjs → docs/*.html
  → node scripts/check.mjs
  → PR + auto merge (legal-sync.yml, cron 3h)
```

### 2.2. Những gì **KHÔNG** có trong quy trình (lỗ hổng Sếp nêu)

| Bước Sếp yêu cầu | Thực tế |
|---|---|
| **Lưu PDF** | **Không có**. Pipeline chỉ lấy HTML text từ luatvietnam. Chỉ 12 file có `pdf_url` trong metadata, 1 PDF tải vào `tmp/` (không track) |
| **OCR PDF → văn bản** | **Không có** trong workflow. `scripts/ocr_pdf.py` tồn tại (pdftoppm + tesseract) nhưng **không được gọi** ở đâu |
| **Đối chiếu PDF gốc** | Không có. Nội dung lấy từ nguồn thứ ba (luatvietnam), chưa xác thực với PDF ký số |
| **Hiển thị metadata** | Front matter `ngay_ban_hanh`, `nguoi_ky`, `nguon_url`... **không được render** ra trang |
| **Phân biệt loại nội dung** | Không có — trang pháp điển và văn bản thật render giống nhau |

### 2.3. Đặc điểm nguồn PDF (đo thực tế)

| Mẫu | Trang | Text layer | Cần OCR? |
|---|---|---|---|
| 179/2026/TT-BTC | 77 | **330 ký tự** (chỉ chữ ký số) | Có |
| 356/2026/NĐ-CP | 4 | 232 ký tự | Có |
| 2430/QĐ-TTg | 2 | 230 ký tự | Có |

⇒ PDF **scan-only**, cần OCR. Chi phí đo được: tesseract 150 DPI ~**3,9 giây/trang**
(1 process); với 4 worker ~0,63 s/trang. Văn bản 77 trang ≈ **50 giây OCR**.
Kích thước PDF: 595 KB – 37 MB (mẫu 8 file trung bình **8 MB**).

⚠️ Nhưng như Đệ #2 đã chứng minh: OCR sai ở các chỗ nguy hiểm
(số hiệu `279/2026/NĐ-CP` → `279/2020`; `Chương III` → `Chương II l`;
`Điều 14` → `Điền 14`), gate hiện chỉ bắt **~22%** lỗi.

---

## 3. Phương án

### 3.1. Nguyên tắc

1. **Không trộn** văn bản pháp luật thật với trang đề mục pháp điển — dùng URL khác nhau.
2. **Toàn văn** lấy từ luatvietnam (text sạch) làm chính, **PDF ký số** làm đối chiếu.
3. **PDF lưu ngoài git** (artifact/storage), OCR chỉ là fallback khi nguồn text không có.
4. **Metadata hiển thị** trên trang — không nằm chết trong front matter.

### 3.2. Tách 2 loại nội dung thành 2 URL space

| Loại | URL mới | Nguồn |
|---|---|---|
| Văn bản pháp luật | `/van-ban/<nhóm>/<slug>/` (giữ nguyên) | PDF ký số + text |
| Bộ Pháp điển (đề mục) | `/phap-dien/<chủ đề>/` | JSON pháp điển |

Chuyển 256 trang pháp điển từ `/van-ban/*` sang `/phap-dien/*`, kèm `301` redirect
(hoặc giữ URL cũ nhưng thêm badge "Trang đề mục — không phải văn bản").
**Việc này cần Sếp quyết** vì đổi URL ảnh hưởng SEO.

### 3.3. Hiển thị văn bản pháp luật (đúng chuẩn)

**Trang chi tiết văn bản** — cấu trúc đề xuất:

```
<Văn bản>                        ← title
[Badge: Thông tư | Bộ Tài chính] ← loại + cơ quan
─────────────────────────────────
| Số hiệu       | 179/2026/TT-BTC          |
| Ngày ban hành | 12/12/2026               |
| Ngày hiệu lực | ...                      |
| Người ký      | Nguyễn Đức Chi           |
| Cơ quan       | Bộ Tài chính             |
| Trích yếu     | ...                      |
| Trạng thái    | Còn hiệu lực             |
| Nguồn         | luatvietnam.vn · PDF ký số|
─────────────────────────────────
Toàn văn
  Chương I ...
  Điều 1. ...
```

- Bảng metadata: **lấy từ front matter**, hiện ở đầu trang.
- Toàn văn: giữ `## Chương`, `### Điều` như hiện tại.
- Thêm **TOC** (mục lục) cho văn bản dài + **nút tải PDF gốc** (khi có).
- Breadcrumb: Trang chủ › Văn bản pháp luật › <nhóm> › <văn bản>.

**Trang đề mục pháp điển** — hiển thị khác hẳn:

```
[Bảng nguồn: Bộ Pháp điển — Bộ Tư pháp]
Lưu ý: Đây là trang tổng hợp điều khoản theo chủ đề, KHÔNG phải một văn bản.
  • Chương I NHỮNG QUY ĐỊNH CHUNG
    - Điều 8.1.LQ.1. Trẻ em            ← rút gọn, KHÔNG hiện mã MAPC thô
    - Điều 8.1.LQ.2. Phạm vi điều chỉnh
```

- **Bỏ mã MAPC** (`08001000000000001000`) khỏi tiêu đề — hiện mã là rác.
- Ẩn phần `...` (truncated) hoặc tải bản đầy đủ.
- Link sang từng văn bản gốc (nếu có trong kho).

### 3.4. Quy trình crawl → lưu PDF → OCR (bổ sung)

```
1. Discovery (giữ)          vanban.chinhphu.vn → queue (docid, số hiệu, PDF url)
2. Tải PDF                  datafiles.chinhphu.vn → cache ngoài git (không commit)
3. Phân loại text layer     pdftotext: >500 chars/trang → dùng text
                            <50 chars/trang → OCR (pdftoppm + tesseract 150 DPI, 4 worker)
4. Đối chiếu                metadata PDF vs luatvietnam (số hiệu, ngày, người ký)
5. Lưu PDF                  nơi ngoài repo (xem 3.5)
6. Gate                     OCR gate + số hiệu + Chương/Điều + page-coverage
7. Build + hiển thị         metadata table + toàn văn + TOC
```

### 3.5. Lưu PDF ở đâu (quan trọng — repo đã 469 MB)

| Option | Lưu PDF | Ưu | Nhược |
|---|---|---|---|
| **A. Release asset** | GitHub Releases (tag `vanban-<năm>`) | Miễn phí, <2GB/file, link ổn định, không phình git | cần workflow upload |
| **B. Cloudflare R2/S3** | CDN riêng | nhanh, CDN | cần cấu hình + tiền |
| ~~C. Commit vào repo~~ | `van-ban/pdf/` | đơn giản | **KHÔNG** — repo đã 469 MB, PDF trung bình 8 MB |

**Đề xuất A**: PDF upload lên GitHub Release theo tháng, metadata giữ `pdf_url` trong front matter.
Như vậy URL PDF có cố định, không cần storage ngoài.

### 3.6. Số liệu chi phí

| Việc | Số lượng | Chi phí |
|---|---|---|
| PDF cần tải (nếu lấy 440 văn bản) | 440 × ~8 MB | **~3,5 GB** → dùng Release |
| OCR nếu làm toàn bộ | 440 × ~50 trang × 0,63 s | **~3,8 giờ** (4 worker) |
| Thời gian/tick (9 văn bản) | 9 × 50 s ≈ 8 phút | nằm trong 240 phút timeout |

---

## 4. Thứ tự thực hiện

| Phase | Việc | Ưu tiên |
|---|---|---|
| **P0** | Thêm **bảng metadata** vào trang chi tiết văn bản (front matter → HTML) | ngay |
| **P0** | **Tách/đánh dấu** 256 trang pháp điển (badge "Trang đề mục") | ngay |
| **P1** | Bỏ **mã MAPC thô** khỏi heading đề mục | ngay |
| **P1** | Tải PDF → GitHub Release, ghi `pdf_url` vào front matter | ngay |
| **P1** | Bot OCR fallback (`ocr_pdf.py`) nối vào workflow | ngay |
| **P2** | Đối chiếu metadata PDF vs luatvietnam trước khi ghi | sau |
| **P2** | TOC + nút tải PDF + breadcrumb | sau |
| **P3** | Đổi URL `/phap-dien/` + redirect 301 | cần Sếp quyết |

## 5. Cần Sếp quyết

1. **Đổi URL** pháp điển sang `/phap-dien/` (kèm redirect) hay giữ URL cũ +
   chỉ thêm badge? — ảnh hưởng SEO.
2. **Lưu PDF** ở GitHub Releases (đề xuất) hay Cloudflare R2?
3. **OCR fallback**: có cần chạy tự động cho văn bản chưa có text không?
   (chi phí ~8 phút/tick, chấp nhận được)
4. **Mức độ can thiệp**: chỉ thêm hiển thị, hay chuyển hẳn 256 trang pháp điển
   ra khỏi `van-ban/`?
