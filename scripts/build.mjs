#!/usr/bin/env node
/* docs.diepxuan.com — build script (src/ -> docs/).
 *
 * Nguồn:
 *   src/assets/     CSS, icon (chép sang docs/assets/)
 *   src/data/       site.json (metadata)
 *   src/templates/  layout.mjs (khung HTML dùng chung)
 *   src/vendor/     marked.esm.js (markdown parser, vendored)
 *   van-ban/        markdown nguồn (744 văn bản)
 *   documents/      markdown tài liệu nội bộ
 *   _posts/         markdown bài viết
 *
 * Output (docs/): HTML tĩnh để GitHub Pages phục vụ từ /docs.
 *   docs/index.html
 *   docs/van-ban/index.html
 *   docs/van-ban/<path>.html            (file không có permalink)
 *   docs/van-ban/<permalink>/index.html (file có permalink)
 *   docs/assets/...                     (CSS, icon)
 *   docs/sitemap.xml, docs/robots.txt, docs/404.html
 *
 * Chạy: node scripts/build.mjs
 *       node scripts/build.mjs --check   (chỉ kiểm tra docs/ khớp src/, exit 1 nếu lệch)
 *
 * Không dependency ngoài (marked đã vendor trong src/vendor/).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, cpSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."));
const SRC = join(root, "src");
const DOCS = join(root, "docs");
const CHECK_ONLY = process.argv.includes("--check");

const { marked } = await import(pathToFileURL(join(SRC, "vendor/marked.esm.js")).href);
const layout = await import(pathToFileURL(join(SRC, "templates/layout.mjs")).href);
const site = JSON.parse(readFileSync(join(SRC, "data/site.json"), "utf8"));

/* ---------- front matter ---------- */
function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  let lastKey = null;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (/^\s*-\s+/.test(raw) && lastKey) {
      const v = raw.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, "");
      if (!Array.isArray(meta[lastKey])) meta[lastKey] = meta[lastKey] ? [meta[lastKey]] : [];
      meta[lastKey].push(v);
      continue;
    }
    const kv = raw.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      lastKey = kv[1];
      let val = kv[2].trim();
      if (val.startsWith("[") && val.endsWith("]")) {
        meta[lastKey] = val.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
      } else {
        meta[lastKey] = val.replace(/^["']|["']$/g, "");
      }
    } else {
      lastKey = null;
    }
  }
  return { meta, body: m[2] };
}

/* Đường dẫn output cho 1 file markdown, giữ đúng URL của site cũ:
   - có `permalink:` -> dùng nguyên
 *   - không có       -> /<đường-dẫn-file>.html  (quy ước Jekyll mặc định)
 */
function outPathFor(mdRelPath, meta) {
  if (meta.permalink) {
    const p = String(meta.permalink).replace(/^\/+|\/+$/g, "");
    return p ? join(p, "index.html") : "index.html";
  }
  // Jekyll post: /<slug-category>/<yyyy>/<mm>/<dd>/<slug>.html
  if (mdRelPath.startsWith("_posts/")) {
    const file = basename(mdRelPath, ".md");          // 2026-05-28-universal-ac-remote
    const m = file.match(/^(\d{4})-(\d{2})-(\d{2})-(.+)$/);
    if (m) {
      const [, y, mo, d, slug] = m;
      let cats = meta.categories || meta.category || "";
      if (Array.isArray(cats)) cats = cats.map((c) => String(c).toLowerCase().replace(/\s+/g, "-")).join("/").trim();
      else cats = String(cats).trim().toLowerCase().replace(/\s+/g, "-");
      const parts = cats ? [...cats.split("/"), y, mo, d, slug] : [y, mo, d, slug];
      return join(...parts) + ".html";
    }
  }
  return mdRelPath.replace(/\.md$/, ".html");
}

/* ---------- đọc nguồn ---------- */
function walkMd(dir, { skip = [] } = {}) {
  const out = [];
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) {
        if (skip.includes(f)) continue;
        walk(p);
      } else if (f.endsWith(".md")) {
        out.push(p);
      }
    }
  })(dir);
  return out.sort();
}

// "phap-dien" trong SKIP_DIRS truoc day de bo thu muc data cu
// (van-ban/phap-dien chua sqlite/json). Nay trang de muc da ra thư mục gốc
// /phap-dien nên KHÔNG bỏ nó; thay vào đó bỏ tên cụ thể của data cũ.
const SKIP_DIRS = ["node_modules", ".git", "venv", "memory", "tmp", "workspace", "crawled", "2026-archive", "sqlite", "scripts", "json"];

const mdSources = [
  ...walkMd(join(root, "van-ban"), { skip: SKIP_DIRS })
    .filter((p) => !(basename(p) === "index.md" && dirname(relative(root, p)) === "van-ban")),
  // Trang đề mục Bộ Pháp điển — URL /phap-dien/...
  ...walkMd(join(root, "phap-dien"), { skip: SKIP_DIRS }),
  ...walkMd(join(root, "documents"), { skip: SKIP_DIRS })
    .filter((p) => basename(p) !== "index.md"),
  ...walkMd(join(root, "_posts"), { skip: SKIP_DIRS }),
];

/* ---------- render ---------- */
marked.setOptions({ gfm: true, breaks: false });

const built = [];      // { outRel, html }
const seen = new Map(); // outRel -> source, phát hiện trùng
const conflicts = [];

// Pass 1: lập bản đồ nguồn -> đường dẫn output để resolve link tương đối.
// Link trong nội dung viết theo đường dẫn repo (vd "bao-hiem/bao-hiem-xa-hoi/"),
// không theo URL trang — khi trang nằm ở /van-ban/<nhom>/ thì browser hiểu sai.
const OUT_BY_REL = new Map();   // "van-ban/bao-hiem/bao-hiem-xa-hoi.md" -> "/van-ban/bao-hiem/bao-hiem-xa-hoi/"
const OUT_BY_DIR = new Map();   // "van-ban/bao-hiem/bao-hiem-xa-hoi"     -> same URL
const subPath = (p) => relative(root, p).replace(/\\/g, "/");

function urlOfOutRel(outRel) {
  if (outRel === "index.html") return "/";
  if (outRel.endsWith("/index.html")) return "/" + outRel.slice(0, -"index.html".length);
  return "/" + outRel;
}

for (const f of mdSources) {
  const raw = readFileSync(f, "utf8");
  const { meta } = parseFrontMatter(raw);
  const rel = subPath(f);
  const outRel = outPathFor(rel, meta);
  const url = urlOfOutRel(outRel);
  OUT_BY_REL.set(rel, url);
  OUT_BY_REL.set(rel.replace(/\.md$/, ".md"), url);
  OUT_BY_DIR.set(rel.replace(/\.md$/, ""), url);
  OUT_BY_DIR.set(rel.replace(/\/index\.md$/, ""), url);
}

// Resolve href tương đối: tính theo thư mục của file nguồn, KHÔNG theo URL.
function resolveRelative(href, srcRel) {
  if (!href || href.startsWith("#") || href.startsWith("/") || href.startsWith("http")
      || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("data:")) {
    return null;
  }
  const [target, hash = ""] = href.split("#");
  if (!target) return null;
  const base = srcRel.slice(0, srcRel.lastIndexOf("/") + 1);
  const parts = [];
  for (const seg of (base + target).split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { parts.pop(); continue; }
    parts.push(seg);
  }
  let key = parts.join("/");
  let suffix = "";
  if (key.endsWith(".md")) {
    suffix = hash ? "#" + hash : "";
    key = key.replace(/\.md$/, ".md");
    if (OUT_BY_REL.has(key)) return OUT_BY_REL.get(key) + suffix;
    return null;
  }
  key = key.replace(/\/$/, "");
  if (OUT_BY_DIR.has(key)) return OUT_BY_DIR.get(key) + (hash ? "#" + hash : "");
  if (OUT_BY_REL.has(key + ".md")) return OUT_BY_REL.get(key + ".md") + (hash ? "#" + hash : "");

  // Fallback: trang phap dien (phap-dien/) va van ban that (van-ban/) la 2 cay
  // tach nhau. Link trong trang phap dien viet theo duong dan cu
  // ("xay-dung-phap-luat-va-thi-hanh-phap-luat/kiem-tra.../") nen phai thu map
  // sang cay con lai, neu khong se gay 26 link sau khi tach thu muc.
  // key da co prefix cay nguon (phap-dien/... hoac van-ban/...) -> doi prefix.
  let alt = null;
  if (key.startsWith("phap-dien/")) alt = "van-ban/" + key.slice("phap-dien/".length);
  else if (key.startsWith("van-ban/")) alt = "phap-dien/" + key.slice("van-ban/".length);
  if (alt) {
    if (OUT_BY_DIR.has(alt)) return OUT_BY_DIR.get(alt) + (hash ? "#" + hash : "");
    if (OUT_BY_REL.has(alt + ".md")) return OUT_BY_REL.get(alt + ".md") + (hash ? "#" + hash : "");
  }
  return null;
}

// Sửa link tương đối trong HTML đã render (chỉ trong phần nội dung bài).
function fixRelativeLinks(html, srcRel) {
  return html.replace(/href="([^"]+)"/g, (whole, href) => {
    const resolved = resolveRelative(href, srcRel);
    return resolved ? `href="${resolved}"` : whole;
  });
}

/* Link tuyet doi /van-ban/... tro toi trang da chuyen sang /phap-dien/ (256
   trang de muc da tach thu muc) -> tu dong tro sang URL moi, khong phai sua
   tung file markdown. Chi doi khi URL cu KHONG con ton tai va URL moi CO ton tai. */
const PD_PERMS = new Set();
for (const f of mdSources) {
  const raw = readFileSync(f, "utf8");
  const { meta } = parseFrontMatter(raw);
  if (meta.permalink && String(meta.permalink).startsWith("/phap-dien/")) {
    PD_PERMS.add(String(meta.permalink).replace(/\/+$/, ""));
  }
}

function fixAbsoluteLinks(html) {
  return html.replace(/href="(\/van-ban\/[^"#?]+)"/g, (whole, href) => {
    const p = href.replace(/\/+$/, "");
    const slash = href.endsWith("/") ? "/" : "";
    const cand = "/phap-dien" + p.slice("/van-ban".length);
    if (PD_PERMS.has(cand) || OUT_BY_DIR.get(cand.slice(1))) {
      if (!OUT_BY_DIR.get(p.slice(1))) return `href="${cand}${slash}"`;
    }
    return whole;
  });
}

/* Trang de muc Bo Phap dien (phap-dien/): nguon markdown dung heading ### <ma MAPC>
   roi moi den tieu de that. Ma MAPC (08001000000000001000...) la ma noi bo cua
   Bo Tu phap, hien ra la rac voi nguoi doc. Doi: heading = tieu de that neu
   ngan (Chuong/Muc/Phan/Tieu/Dieu), bo han ma MAPC. */
function transformPhapdien(body) {
  return body.replace(/^### (\d{16,})[ \t]*\n+([^\n]+)$/gm, (whole, code, text) => {
    const label = text.trim();
    const isStructural = /^(Chương|Mục|Phần|Tiểu|Điều)\b/.test(label);
    const short = label.length <= 160 && !label.endsWith("...");
    if (isStructural && short) return `### ${label}`;
    return label;   // khong phai tieu de ngan -> de dong thuong, bo heading
  });
}

/* Khoi ghi chu tren trang de muc: nguoi doc phai biet day KHONG phai van ban. */
function phapdienNote() {
  return `<div class="dx-alert">
  <strong>Đây là trang đề mục Bộ Pháp điển</strong> — tổng hợp điều khoản theo chủ đề
  (Bộ Tư pháp), không phải một văn bản pháp luật. Mỗi điều trích dẫn nguồn gốc
  ngay dưới tiêu đề.
</div>`;
}

/* Bang thong tin van ban lay tu front matter (ngay_ban_hanh, nguoi_ky, ...).
   Truoc day metadata nam chet trong front matter, khong hien ra trang. Chi ap
   dung cho VAN BAN THAT (van-ban/ + layout: vanban / van-ban / document / vb),
   KHONG ap cho trang de muc phap dien. Neu than bai da co bang "THONG TIN VAN
   BAN" (341 file) thi bo qua de khong trung 2 bang. */
const META_LABELS = [
  ["so_hieu", "Số hiệu"],
  ["loai_van_ban", "Loại văn bản"],
  ["co_quan_ban_hanh", "Cơ quan ban hành"],
  ["nguoi_ky", "Người ký"],
  ["chuc_danh_nguoi_ky", "Chức danh người ký"],
  ["ngay_ban_hanh", "Ngày ban hành"],
  ["ngay_hieu_luc", "Ngày hiệu lực"],
  ["trang_thai", "Trạng thái"],
  ["linh_vuc", "Lĩnh vực"],
  ["trich_yeu", "Trích yếu"],
  ["ngon_ngu", "Ngôn ngữ"],
  ["thay_the", "Thay thế"],
];
const META_ALIAS = {
  sohieu: "so_hieu", ngaybanhanh: "ngay_ban_hanh", ngayhieuluc: "ngay_hieu_luc",
  ngay_co_hieu_luc: "ngay_hieu_luc", nguoiky: "nguoi_ky", signer: "nguoi_ky",
  loaivanban: "loai_van_ban", trichyeu: "trich_yeu",
  coquananbanhanh: "co_quan_ban_hanh", hieuluc: "ngay_hieu_luc",
  trangthai: "trang_thai", status: "trang_thai", effective_date: "ngay_hieu_luc",
};

function pdfLinkBlock(meta) {
  const val = (k) => {
    const v = meta[k] ?? meta[META_ALIAS[k]] ??
      Object.entries(META_ALIAS).filter(([, t]) => t === k)
        .map(([a]) => meta[a]).find((x) => x);
    return v == null ? "" : String(v).trim();
  };
  const pdfUrl = val("pdf_url");
  const relAsset = val("pdf_release");
  const relTag = val("pdf_release_tag") || "vanban-pdf";
  if (relAsset) {
    const href = `https://github.com/diepxuan/diepxuan.github.io/releases/download/${encodeURIComponent(relTag)}/${encodeURIComponent(relAsset.split("/").pop())}`;
    return `<p class="dx-pdf-link"><a class="dx-btn" href="${href}" rel="noopener">Tải PDF gốc (bản ký số)</a></p>`;
  }
  if (pdfUrl) {
    return `<p class="dx-pdf-link"><a class="dx-btn" href="${layout.esc(pdfUrl)}" rel="noopener">Tải PDF gốc</a></p>`;
  }
  return "";
}

function metadataTable(meta, hasBodyTable) {
  if (hasBodyTable) return pdfLinkBlock(meta);
  const val = (k) => {
    const v = meta[k] ?? meta[META_ALIAS[k]] ??
      Object.entries(META_ALIAS).filter(([, t]) => t === k)
        .map(([a]) => meta[a]).find((x) => x);
    return v == null ? "" : String(v).trim();
  };
  const rows = [];
  for (const [k, label] of META_LABELS) {
    const v = val(k);
    if (!v || v === "-" || v === "Đang cập nhật") continue;
    rows.push(`<tr><th>${layout.esc(label)}</th><td>${layout.esc(v)}</td></tr>`);
  }
  // Link PDF goc (Sếp quyết: lưu GitHub Releases, không commit PDF vào git)
  // do pdfLinkBlock() lo, khong lap lai trong bang.
  const pdf = pdfLinkBlock(meta);
  if (!rows.length) return pdf;
  return `<table class="dx-meta-table"><tbody>
${rows.join("\n")}
</tbody></table>` + pdf;
}

function renderOne(absPath) {
  const rel = relative(root, absPath).replace(/\\/g, "/");
  const raw = readFileSync(absPath, "utf8");
  const { meta, body } = parseFrontMatter(raw);
  const outRel = outPathFor(rel, meta);

  if (seen.has(outRel)) {
    conflicts.push({ outRel, a: seen.get(outRel), b: rel });
    return null;
  }
  seen.set(outRel, rel);

  // Link noi bo kieu markdown (.md) -> .html de HTML tinh khong bi gay.
  const bodyFixed = body.replace(/(\]\()([^)\s]+\.md)(#[^)]*)?(\))/g,
    (_, a, pth, hash = "", c) => `${a}${pth.replace(/\.md$/, ".html")}${hash}${c}`);
  const isPd = rel.startsWith("phap-dien/");
  const bodyPrepared = isPd ? transformPhapdien(bodyFixed) : bodyFixed;
  const htmlRaw = fixAbsoluteLinks(fixRelativeLinks(marked.parse(bodyPrepared), rel));
  const hasBodyTable = /THÔNG TIN VĂN BẢN|class="dx-meta-table"/.test(htmlRaw);
  const metaTable = isPd ? "" : metadataTable(meta, hasBodyTable);
  const html = (isPd ? phapdienNote() : metaTable) + htmlRaw;
  const title = meta.title || rel.replace(/\.md$/, "");
  const active = "/" + outRel.split("/")[0] + "/";
  const page = layout.page({
    title,
    body: `<section class="dx-section">
  <div class="dx-container">
    <article class="dx-prose">${html}</article>
  </div>
</section>`,
    description: meta.description || "",
    active,
    canonical: "/" + outRel.replace(/index\.html$/, ""),
  });
  return { outRel, html: page, source: rel, meta };
}

for (const f of mdSources) {
  const r = renderOne(f);
  if (r) built.push(r);
}

/* ---------- trang chủ, 404, sitemap, robots ---------- */
const home = layout.page({
  title: site.name,
  active: "/",
  description: site.description,
  canonical: "/",
  body: `<section class="dx-hero">
  <div class="dx-container">
    <h1 class="dx-hero__title">${layout.esc(site.name)}</h1>
    <p class="dx-hero__lead">${layout.esc(site.description)}</p>
    <div class="dx-actions">
      <a class="dx-btn dx-btn--primary" href="/van-ban/">Xem văn bản pháp luật</a>
      <a class="dx-btn dx-btn--ghost" href="/documents/">Tài liệu nội bộ</a>
    </div>
  </div>
</section>

<section class="dx-section">
  <div class="dx-container">
    <h2 class="dx-h2">Mục chính</h2>
    <p class="dx-subtitle">Kho văn bản pháp luật, tài liệu nội bộ và bài viết kỹ thuật của Điệp Xuân.</p>
    <div class="dx-grid">
      <article class="dx-card">
        <h3 class="dx-card__title">Văn bản Pháp luật</h3>
        <p class="dx-card__text">Kho văn bản pháp luật, phân theo lĩnh vực.</p>
        <p class="dx-card__link"><a href="/van-ban/">van-ban/</a></p>
      </article>
      <article class="dx-card">
        <h3 class="dx-card__title">Tài liệu Nội bộ</h3>
        <p class="dx-card__text">Tài liệu, báo cáo và quy trình nội bộ công ty.</p>
        <p class="dx-card__link"><a href="/documents/">documents/</a></p>
      </article>
      <article class="dx-card">
        <h3 class="dx-card__title">Tin tức</h3>
        <p class="dx-card__text">Bài viết kỹ thuật và hướng dẫn của đội ngũ.</p>
        <p class="dx-card__link"><a href="/news/">news/</a></p>
      </article>
    </div>
  </div>
</section>`,
});

/* Trang /van-ban/ — sinh tinh tu du lieu that.
   Bản cũ (van-ban/index.md) render bằng JavaScript + 36 số đếm gõ cứng, sai 23
   nhóm và thiếu 66 nhóm. Ở đây: đọc front matter các trang nhóm, đếm file thật. */
const groupPages = new Map();   // slug -> title
for (const p of walkMd(join(root, "van-ban"), { skip: SKIP_DIRS })) {
  const { meta } = parseFrontMatter(readFileSync(p, "utf8"));
  if (!meta.permalink) continue;
  const m = String(meta.permalink).match(/^\/van-ban\/([a-z0-9-]+)\/?$/);
  if (m) groupPages.set(m[1], meta.title || m[1]);
}

/* Nhóm kỹ thuật, không phải lĩnh vực pháp luật — không hiện trong danh mục. */
const NON_GROUP_DIRS = new Set(["tracking", "chua-phan-loai"]);
const LEGACY_DIRS = new Set(["_layouts", "crawled", "phap-dien", "2026-archive", ...NON_GROUP_DIRS]);

/* Ten hien thi (tieng Viet co dau) cho nhom chua co trang index.
   Cac nhom da co trang markdown thi dung title trong front matter cua trang do. */
const GROUP_TITLES = {
  "an-ninh-quoc-gia": "An ninh quốc gia",
  "an-ninh-trat-tu": "An ninh, trật tự",
  "an-ninh-xuat-nhap-canh": "An ninh xuất nhập cảnh",
  "an-sinh-xa-hoi": "An sinh xã hội",
  "bao-chi": "Báo chí",
  "bao-hiem": "Bảo hiểm",
  "bien-gioi-quoc-gia": "Biên giới quốc gia",
  "bo-noi-vu": "Bộ Nội vụ",
  "bo-tro-tu-phap": "Bổ trợ tư pháp",
  "buu-chinh-vien-thong": "Bưu chính, viễn thông",
  "can-bo": "Cán bộ",
  "can-bo-cong-chuc-vien-chuc": "Cán bộ, công chức, viên chức",
  "chinh-phu": "Chính phủ",
  "chinh-quyen-dia-phuong": "Chính quyền địa phương",
  "chinh-sach-xa-hoi": "Chính sách xã hội",
  "chung-khoan": "Chứng khoán",
  "co-cau-to-chuc": "Cơ cấu tổ chức",
  "cong-an": "Công an",
  "cong-nghiep": "Công nghiệp",
  "cong-thuong": "Công thương",
  "da-nganh": "Đa ngành",
  "dan-so-gia-dinh-tre-em-binh-dang-gioi": "Dân số, gia đình, trẻ em, bình đẳng giới",
  "dan-su": "Dân sự",
  "dan-toc": "Dân tộc",
  "dat-dai": "Đất đai",
  "dat-dai-dau-tu": "Đất đai, đầu tư",
  "dau-thua": "Đấu thầu",
  "dau-tu": "Đầu tư",
  "doanh-nghiep-hop-tac-xa": "Doanh nghiệp, hợp tác xã",
  "giao-duc": "Giáo dục",
  "giao-duc-dao-tao": "Giáo dục, đào tạo",
  "giao-thong": "Giao thông",
  "giao-thong-duong-bo": "Giao thông đường bộ",
  "giao-thong-van-tai": "Giao thông, vận tải",
  "hai-quan-thuong-mai": "Hải quan, thương mại",
  "hang-hai": "Hàng hải",
  "hanh-chinh": "Hành chính",
  "hanh-chinh-tu-phap": "Hành chính tư pháp",
  "hinh-su": "Hình sự",
  "hoa-chat": "Hóa chất",
  "ke-toan-kiem-toan": "Kế toán, kiểm toán",
  "khieu-nai-to-cao": "Khiếu nại, tố cáo",
  "khoa-hoc": "Khoa học",
  "khoa-hoc-cong-nghe": "Khoa học, công nghệ",
  "kinh-te": "Kinh tế",
  "lao-dong": "Lao động",
  "moi-truong": "Môi trường",
  "nang-luong": "Năng lượng",
  "nang-luong-tai-nguyen": "Năng lượng, tài nguyên",
  "ngan-hang": "Ngân hàng",
  "ngan-hang-tien-te": "Ngân hàng, tiền tệ",
  "ngoai-giao": "Ngoại giao",
  "ngoai-giao-dieu-uoc-quoc-te": "Ngoại giao, điều ước quốc tế",
  "noi-vu": "Nội vụ",
  "noi-vu-hanh-chinh": "Nội vụ, hành chính",
  "nong-nghiep": "Nông nghiệp",
  "nong-nghiep-nong-thon": "Nông nghiệp, nông thôn",
  "nong-nghiep-va-moi-truong": "Nông nghiệp và môi trường",
  "quan-ly-hanh-chinh": "Quản lý hành chính",
  "quoc-phong": "Quốc phòng",
  "tai-chinh": "Tài chính",
  "tai-chinh-ngan-sach": "Tài chính, ngân sách",
  "tai-nguyen": "Tài nguyên",
  "tai-nguyen-moi-truong": "Tài nguyên, môi trường",
  "tai-san-cong-no-cong-du-tru-nha-nuoc": "Tài sản công, nợ công, dự trữ nhà nước",
  "thanh-tra": "Thanh tra",
  "the-thao": "Thể thao",
  "thi-dua": "Thi đua",
  "thi-dua-khen-thuong-cac-danh-hieu-vinh-du-nha-nuoc": "Thi đua, khen thưởng, các danh hiệu vinh dự nhà nước",
  "thi-hanh-an": "Thi hành án",
  "thong-ke": "Thống kê",
  "thong-tin-bao-chi-xuat-ban": "Thông tin, báo chí, xuất bản",
  "thu-y": "Thú y",
  "thue": "Thuế",
  "thue-hoac-hai-quan": "Thuế hoặc hải quan",
  "thue-phi-le-phi": "Thuế, phí, lệ phí",
  "thue-phi-le-phi-cac-khoan-thu-khac": "Thuế, phí, lệ phí, các khoản thu khác",
  "thuong-mai": "Thương mại",
  "thuong-mai-cong-thuong": "Thương mại, công thương",
  "thuong-mai-dau-tu-chung-khoan": "Thương mại, đầu tư, chứng khoán",
  "thuong-mai-dien-tu": "Thương mại điện tử",
  "tiep-can-thong-tin": "Tiếp cận thông tin",
  "to-chuc-bo-may-nha-nuoc": "Tổ chức bộ máy nhà nước",
  "to-chuc-chinh-tri-xa-hoi-hoi": "Tổ chức chính trị - xã hội, hội",
  "to-chuc-nha-nuoc": "Tổ chức nhà nước",
  "to-tung-va-cac-phuong-thuc-giai-quyet-tranh-chap": "Tố tụng và các phương thức giải quyết tranh chấp",
  "ton-giao-tin-nguong": "Tôn giáo, tín ngưỡng",
  "trat-tu-an-toan-xa-hoi": "Trật tự, an toàn xã hội",
  "tu-phap": "Tư pháp",
  "tu-phap-thi-hanh-an": "Tư pháp, thi hành án",
  "tuong-tro-tu-phap": "Tương trợ tư pháp",
  "van-hoa": "Văn hóa",
  "van-hoa-the-thao-du-lich": "Văn hóa, thể thao, du lịch",
  "van-hoa-truyen-thong": "Văn hóa truyền thống",
  "van-phong-chinh-phu": "Văn phòng Chính phủ",
  "van-thu-luu-tru": "Văn thư lưu trữ",
  "vi-pham-hanh-chinh": "Vi phạm hành chính",
  "vien-thong-buu-chinh": "Viễn thông, bưu chính",
  "vien-thong-cong-nghe-thong-tin": "Viễn thông, công nghệ thông tin",
  "xa-hoi": "Xã hội",
  "xay-dung": "Xây dựng",
  "xay-dung-nha-o-do-thi": "Xây dựng, nhà ở, đô thị",
  "xay-dung-phap-luat-va-thi-hanh-phap-luat": "Xây dựng pháp luật và thi hành pháp luật",
  "xuat-nhap-canh": "Xuất nhập cảnh",
  "xuat-nhap-khau": "Xuất nhập khẩu",
  "y-te": "Y tế",
  "y-te-duoc": "Y tế, dược",
};

function slugToTitle(slug) {
  if (GROUP_TITLES[slug]) return GROUP_TITLES[slug];
  const s = slug.replace(/-/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const groupRows = [];
for (const name of readdirSync(join(root, "van-ban"), { withFileTypes: true })) {
  if (!name.isDirectory() || LEGACY_DIRS.has(name.name)) continue;
  const count = walkMd(join(root, "van-ban", name.name), { skip: SKIP_DIRS }).length;
  if (count === 0) continue;
  groupRows.push({
    slug: name.name,
    title: groupPages.get(name.name) || slugToTitle(name.name),
    count,
    hasPage: groupPages.has(name.name),
  });
}
groupRows.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, "vi"));

// Tong van ban = tong cac nhom (khong tinh 66 file o root: 42 file do la
// trang nhom, con lai la van ban le chua xep nhom — tranh dem trung 2 lan).
const totalDocs = groupRows.reduce((a, g) => a + g.count, 0);

const vanBanIndex = layout.page({
  title: "Văn bản Pháp luật",
  active: "/van-ban/",
  canonical: "/van-ban/",
  description: "Kho văn bản pháp luật, phân loại theo lĩnh vực.",
  body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">Văn bản Pháp luật</h1>
    <p class="dx-subtitle">${totalDocs} văn bản, phân loại theo ${groupRows.length} lĩnh vực.</p>
    <div class="dx-grid">
${groupRows.map((g) => `      <a class="dx-card" href="/van-ban/${g.slug}/">
        <h2 class="dx-card__title">${layout.esc(g.title)}</h2>
        <p class="dx-card__text">${g.count} văn bản</p>
      </a>`).join("\n")}
    </div>
  </div>
</section>`,
});

/* Trang index /phap-dien/ — 42 chu de, moi chu de co the co trang con. */
const pdRows = [];
for (const p of walkMd(join(root, "phap-dien"), { skip: SKIP_DIRS })) {
  if (dirname(p) !== join(root, "phap-dien")) continue;
  const { meta } = parseFrontMatter(readFileSync(p, "utf8"));
  const slug = basename(p, ".md");
  const sub = walkMd(join(root, "phap-dien", slug), { skip: SKIP_DIRS }).length;
  pdRows.push({ slug, title: meta.title || slugToTitle(slug), sub });
}
pdRows.sort((a, b) => a.title.localeCompare(b.title, "vi"));

const phapDienIndex = layout.page({
  title: "Bộ Pháp điển",
  active: "/phap-dien/",
  canonical: "/phap-dien/",
  description: "Bộ Pháp điển — tổng hợp điều khoản theo chủ đề của Bộ Tư pháp.",
  body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">Bộ Pháp điển</h1>
    <p class="dx-subtitle">${pdRows.length} chủ đề đề mục, ${pdRows.reduce((a, r) => a + r.sub, 0)} đề mục con.</p>
    <div class="dx-alert">
      Trang đề mục pháp điển là <strong>bảng chỉ mục</strong> các điều khoản theo chủ đề
      (Bộ Tư pháp tổng hợp), không phải một văn bản pháp luật. Mỗi điều ghi rõ văn bản nguồn.
    </div>
    <div class="dx-grid">
${pdRows.map((r) => `      <a class="dx-card" href="/phap-dien/${r.slug}/">
        <h2 class="dx-card__title">${layout.esc(r.title)}</h2>
        <p class="dx-card__text">${r.sub} đề mục con</p>
      </a>`).join("\n")}
    </div>
  </div>
</section>`,
});

/* Trang index cho nhom chua co file markdown (67 nhom): build-time, KHONG sua
   nguon. Nhom co trang markdown thi trang do giu nguyen (no da co trong built). */
const groupIndexPages = [];
const builtIndexSet = new Set(built.map((b) => b.outRel));
for (const g of groupRows) {
  if (g.hasPage) continue;
  const outRel = `van-ban/${g.slug}/index.html`;
  if (builtIndexSet.has(outRel)) continue;
  const docs = walkMd(join(root, "van-ban", g.slug), { skip: SKIP_DIRS })
    .map((p) => {
      const { meta } = parseFrontMatter(readFileSync(p, "utf8"));
      const rel = relative(root, p).replace(/\\/g, "/");
      // Dung URL output that (permalink) — file co the co permalink duong-dan-khac.
      const href = OUT_BY_REL.get(rel) || ("/" + rel.replace(/\.md$/, ".html"));
      return { title: meta.title || basename(p, ".md"), href };
    })
    .sort((a, b) => a.title.localeCompare(b.title, "vi"));
  built.push({
    outRel,
    html: layout.page({
      title: g.title,
      active: "/van-ban/",
      canonical: `/van-ban/${g.slug}/`,
      body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">${layout.esc(g.title)}</h1>
    <p class="dx-subtitle">${g.count} văn bản trong lĩnh vực này.</p>
    <ul class="dx-list">
${docs.map((d) => `      <li><a href="${d.href}">${layout.esc(d.title)}</a></li>`).join("\n")}
    </ul>
  </div>
</section>`,
    }),
    source: `(generated) van-ban/${g.slug}/index.html`,
  });
}

const notFound = layout.notFound();

/* Trang /news/ — danh sách bài viết thật (thay cho Liquid loop cũ). */
const posts = walkMd(join(root, "_posts"))
  .map((p) => {
    const { meta } = parseFrontMatter(readFileSync(p, "utf8"));
    const file = basename(p, ".md");
    const m = file.match(/^(\d{4})-(\d{2})-(\d{2})-(.+)$/);
    if (!m) return null;
    const [, y, mo, d, slug] = m;
    let cats = meta.categories || meta.category || "";
    if (Array.isArray(cats)) cats = cats.map((c) => String(c).toLowerCase().replace(/\s+/g, "-")).join("/");
    else cats = String(cats).trim().toLowerCase().replace(/\s+/g, "-");
    const href = "/" + (cats ? cats + "/" : "") + `${y}/${mo}/${d}/${slug}.html`;
    return { title: meta.title || slug, date: `${d}/${mo}/${y}`, iso: `${y}-${mo}-${d}`, href };
  })
  .filter(Boolean)
  .sort((a, b) => (b.iso + b.href).localeCompare(a.iso + a.href));

const newsPage = layout.page({
  title: "Tin tức",
  active: "/news/",
  canonical: "/news/",
  body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">Tin tức Kỹ thuật &amp; Bài viết</h1>
    <p class="dx-subtitle">Cập nhật mới nhất, hướng dẫn và tài liệu kỹ thuật từ đội ngũ Điệp Xuân.</p>
    <ul class="dx-list">
${posts.map((p) => `      <li><a href="${p.href}">${layout.esc(p.title)}</a><span class="dx-list__meta">${p.date}</span></li>`).join("\n")}
    </ul>
  </div>
</section>`,
});

/* Trang /documents/ — danh sách tài liệu nội bộ thật. */
const docFiles = walkMd(join(root, "documents"), { skip: SKIP_DIRS })
  .map((p) => {
    const { meta } = parseFrontMatter(readFileSync(p, "utf8"));
    const rel = relative(root, p).replace(/\.md$/, ".html");
    return { title: meta.title || basename(p, ".md"), href: "/" + rel };
  })
  .filter((d) => !d.href.endsWith("/documents/index.html"))
  .sort((a, b) => a.title.localeCompare(b.title, "vi"));

const documentsPage = layout.page({
  title: "Tài liệu",
  active: "/documents/",
  canonical: "/documents/",
  body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">Tài liệu Nội bộ</h1>
    <p class="dx-subtitle">Kho lưu trữ tài liệu, báo cáo và quy trình nội bộ của Công ty TNHH Điệp Xuân.</p>
    <ul class="dx-list">
${docFiles.map((d) => `      <li><a href="${d.href}">${layout.esc(d.title)}</a></li>`).join("\n")}
    </ul>
  </div>
</section>`,
});

/* ---------- ghi ra đĩa (hoặc --check) ---------- */
if (CHECK_ONLY) {
  let drift = 0;
  for (const b of built) {
    const p = join(DOCS, b.outRel);
    if (!existsSync(p)) { console.log("MISSING", b.outRel); drift++; continue; }
    if (readFileSync(p, "utf8") !== b.html) { console.log("STALE  ", b.outRel); drift++; }
  }
  console.log(`\n${built.length} trang | lệch: ${drift}`);
  process.exit(drift ? 1 : 0);
}

rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });

for (const b of built) {
  const p = join(DOCS, b.outRel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, b.html, "utf8");
}

/* Redirect 301 (meta refresh) cho URL /van-ban/ cu cua trang phap dien da
   chuyen sang /phap-dien/ (256 trang). Chi sinh khi URL cu KHONG con trang
   nao — 28 URL cu van la group page van ban that thi giu nguyen.
   canonical tro URL moi de Google gop tin hieu. */
const redirects = existsSync(join(SRC, "data/redirects.json"))
  ? JSON.parse(readFileSync(join(SRC, "data/redirects.json"), "utf8")).links
  : {};
const builtUrls = new Set(built.map((b) => urlOfOutRel(b.outRel)));
let redirectCount = 0;
for (const [from, to] of Object.entries(redirects)) {
  if (builtUrls.has(from)) continue;              // URL cu con trang that
  if (!builtUrls.has(to)) continue;               // URL moi khong ton tai -> bo
  const rel = join(from.replace(/^\/+/, ""), "index.html");
  if (existsSync(join(DOCS, rel))) continue;
  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>Đã chuyển trang</title>
<link rel="canonical" href="${layout.esc(site.origin + to)}">
<meta name="robots" content="noindex, follow">
<meta http-equiv="refresh" content="0; url=${layout.esc(to)}">
</head>
<body>
<p>Trang này đã chuyển sang <a href="${layout.esc(to)}">${layout.esc(to)}</a>.</p>
<script>location.replace(${JSON.stringify(to)});</script>
</body>
</html>
`;
  mkdirSync(dirname(join(DOCS, rel)), { recursive: true });
  writeFileSync(join(DOCS, rel), html, "utf8");
  redirectCount++;
}

writeFileSync(join(DOCS, "index.html"), home, "utf8");
writeFileSync(join(DOCS, "404.html"), notFound, "utf8");
mkdirSync(join(DOCS, "van-ban"), { recursive: true });
writeFileSync(join(DOCS, "van-ban/index.html"), vanBanIndex, "utf8");
mkdirSync(join(DOCS, "phap-dien"), { recursive: true });
writeFileSync(join(DOCS, "phap-dien/index.html"), phapDienIndex, "utf8");
mkdirSync(join(DOCS, "news"), { recursive: true });
writeFileSync(join(DOCS, "news/index.html"), newsPage, "utf8");
mkdirSync(join(DOCS, "documents"), { recursive: true });
writeFileSync(join(DOCS, "documents/index.html"), documentsPage, "utf8");

cpSync(join(SRC, "assets"), join(DOCS, "assets"), { recursive: true });
writeFileSync(join(DOCS, ".nojekyll"), "", "utf8");
writeFileSync(join(DOCS, "CNAME"), "docs.diepxuan.com\n", "utf8");

const urls = built
  .map((b) => "/" + b.outRel.replace(/index\.html$/, ""))
  .filter((u) => !u.endsWith("404"))
  .sort();
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.w3.org/1999/sitemap-image/1.1 http://www.sitemaps.org/schemas/sitemap/0.9">
`;
writeFileSync(join(DOCS, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", "/news/", "/documents/"].concat(urls).map((u) => `  <url><loc>${site.origin}${u}</loc></url>`).join("\n")}
</urlset>
`, "utf8");

writeFileSync(join(DOCS, "robots.txt"), `User-agent: *
Allow: /

Sitemap: ${site.origin}/sitemap.xml
`, "utf8");

console.log(`Đã build ${built.length} trang + index + 404 + sitemap (${urls.length + 1} URL)`);
if (redirectCount) console.log(`Redirect /van-ban/ -> /phap-dien/: ${redirectCount} trang`);
if (conflicts.length) {
  console.log(`\nCẢNH BÁO: ${conflicts.length} đường dẫn trùng (giữ file đầu tiên):`);
  for (const c of conflicts) console.log(`  ${c.outRel}  ← ${c.a} | ${c.b}`);
}
console.log(`Tổng file docs/: ${readdirSync(DOCS).length} mục gốc`);
