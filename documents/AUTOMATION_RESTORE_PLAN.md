# AUTOMATION_RESTORE_PLAN.md

Phương án khôi phục automation cho workspace github-io.
Trạng thái: **ĐANG CHỜ SẾP DUYỆT** — không có thay đổi hệ thống nào được thực hiện.

Ngày lập: 2026-11-12. Cập nhật: 2026-12-17 — bỏ phương án gateway cũ theo yêu cầu Sếp.
Người lập: Bot.

---

## 1. Hiện trạng (đo tại thời điểm lập)

| Hạng mục | Giá trị |
|---|---|
| Cron job `crawl-vanban` | Không còn chạy. Lần chạy OK cuối: 2026-09-15 13:18 |
| Hermes cron | `hermes cron list` → "No scheduled jobs" |
| systemd timer | Không có timer nào cho github-io |
| crontab root | Trống (chỉ ghi chú mặc định) |
| Node runtime | `/usr/bin/node` **không còn**; DSH chạy bằng `~/.nvm/versions/node/v26.13.0/bin/node` |
| DSH web service | `dsh-web.service` active, enabled, chạy OK |

**Kết luận**: không tồn tại bất kỳ scheduler nào đang gọi workspace này. Toàn bộ nội dung dừng từ 2026-09-15 là do thiếu automation, không phải do lỗi nội dung.

---

## 2. Bối cảnh

Automation trước đây chạy qua một gateway đã bị gỡ khỏi máy ngày 2026-11-05.

Nguyên nhân dừng: model cấu hình trên provider `9router` không tồn tại — API trả 114 model,
không có model nào khớp tên đã cấu hình. Mọi run đều `FailoverError: The selected model
was not found by the provider`, cron ghi `consecutive_errors = 1174`.

Đây là lỗi cấu hình, không phải lỗi nội dung. phương án cũ đã được loại bỏ; chỉ còn hai
lựa chọn dưới đây.

---

## 3. Hai phương án

### Phương án 1 — Hermes cron (khuyến nghị)

Hermes gateway đang chạy sẵn (PID 444, `gateway_state: running`, Telegram connected).
Chỉ cần tạo job định kỳ.

```bash
hermes cron create "every 2h" \
  --name crawl-vanban \
  --workdir /data/github-io \
  --deliver local \
  "Đọc HEARTBEAT.md trong workspace và thực hiện đúng quy trình task crawl-vanban. Tuân thủ SOUL.md và OCR_QUALITY_GATE.md."
```

Cú pháp đã kiểm chứng tại 2026-11-12 bằng `hermes cron create --help`:

```text
usage: hermes cron create [-h] [--name NAME] [--deliver DELIVER]
                          [--repeat REPEAT] [--skill SKILLS] [--script SCRIPT]
                          [--no-agent] [--workdir WORKDIR]
                          schedule [prompt]
```

- `schedule`: `30m`, `every 2h`, hoặc cron expression `0 9 * * *`.
- `--workdir`: inject `AGENTS.md` của repo và dùng làm cwd — đúng nhu cầu.
- `--deliver local`: kết quả lưu local, không đẩy ra kênh chat.
- `--no-agent`: chế độ watchdog, chạy script không qua LLM (dùng khi chỉ cần kiểm tra trạng thái).

| Ưu điểm | Nhược điểm |
|---|---|
| Không cài thêm package; dùng runtime đang chạy | Phải map lại logic HEARTBEAT.md sang prompt của Hermes |
| Không đụng tới node/systemd | Khác engine so với lịch sử commit trước đây |
| Không phụ thuộc gateway cũ | Cần kiểm chứng skills/tools tương đương (spawn sub-agent, git, ocr) |
| Có sẵn cơ chế kanban dispatch (`dispatch_in_gateway: true`) | |

Rủi ro: **trung bình**, nhưng có thể kiểm chứng từng bước.

### Phương án 2 — Cron hệ thống gọi DSH headless (đơn giản nhất)

Dùng `crontab` gọi `dsh headless` mỗi 30 phút.

```bash
# crontab -e
*/30 * * * * cd /data/github-io && PATH=/root/.nvm/versions/node/v26.13.0/bin:$PATH /root/.npm-global/bin/dsh headless "Đọc HEARTBEAT.md và thực hiện task crawl-vanban theo đúng quy trình" >> /var/log/github-io-heartbeat.log 2>&1
```

| Ưu điểm | Nhược điểm |
|---|---|
| Đơn giản nhất, không phụ thuộc gateway nào | Không có state/session continuity giữa các lần chạy |
| Dễ debug (log thẳng ra file) | Không có cơ chế chống chạy chồng (overlap) |
| Không đụng cấu hình hiện có | Mỗi lần chạy là session mới, tốn context đọc lại quy trình |

Rủi ro: **thấp** về hệ thống, nhưng chất lượng vận hành thấp hơn.

---

## 4. So sánh

| Tiêu chí | 1 — Hermes cron | 2 — DSH + crontab |
|---|---|---|
| Công sức triển khai | Trung bình | Thấp |
| Rủi ro hệ thống | Trung bình | Thấp |
| Continuity giữa các lần chạy | Có | Không |
| Chống chạy chồng | Có | Không |
| Khôi phục đúng hành vi cũ | Gần đúng | Khác |
| Phụ thuộc mới | Không | Không |

**Khuyến nghị: Phương án 1**, có phương án 2 làm bước đệm.

---

## 5. Kế hoạch triển khai đề xuất (Phương án 1)

### Bước 0 — Kiểm chứng trước khi đổi (không thay đổi hệ thống)

1. `hermes cron create --help` để lấy cú pháp chính xác.
2. Chạy thử một lượt **thủ công** `dsh headless` với prompt heartbeat, xem bot có thực hiện đúng quy trình không.
3. Xác nhận bot có quyền: tạo branch, commit, push, tạo PR (kiểm tra `gh auth status`).
4. Đo thời gian một lượt chạy để chọn interval phù hợp (30m có thể quá dày).

### Bước 1 — Pilot 1 task, interval dài

- Tạo job `crawl-vanban` với interval **2h** thay vì 30m.
- Theo dõi 3 lượt chạy liên tiếp.
- Điều kiện dừng khẩn: nếu 2 lượt liên tiếp fail → tự disable job, báo Sếp.

### Bước 2 — Nâng dần

- Nếu 3 lượt OK và PR active được cập nhật đúng: nâng lên 1h, rồi 30m.
- Không nâng nếu tỉ lệ lỗi > 20%.

### Bước 3 — Bổ sung guard

- Chống chạy chồng: kiểm tra lock file trước khi chạy.
- Giới hạn: mỗi lượt tối đa 1 văn bản crawl (tránh PR phình to).
- Tự động tạo PR mới nếu PR active đã merged/closed.

---

## 6. Việc cần Sếp quyết

1. Chọn phương án nào trong 1 / 2.
2. Nếu chọn 1: có đồng ý chạy thử thủ công 1 lượt trước khi tạo cron không.
3. Interval khởi điểm: 2h (đề xuất) hay giữ 30m như cũ.
4. Mức tự chủ: bot được tự push + tạo PR như trước, hay chỉ commit local để Sếp review.

---

## 7. Ghi chú kỹ thuật

- `9router` test tại 2026-11-12: endpoint `http://10.0.0.101:3000/v1/models` trả 114 model; các model cấu hình cũ không tồn tại.
- `/usr/bin/node` đã mất; mọi script dùng `#!/usr/bin/env node` chỉ chạy khi PATH có nvm. `dsh-web.service` đã xử lý đúng bằng cách `source /root/.nvm/nvm.sh`.
