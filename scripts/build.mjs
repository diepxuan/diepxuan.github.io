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

const SKIP_DIRS = ["node_modules", ".git", "venv", "memory", "tmp", "workspace", "crawled", "phap-dien", "2026-archive"];

const mdSources = [
  ...walkMd(join(root, "van-ban"), { skip: SKIP_DIRS }),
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
  return null;
}

// Sửa link tương đối trong HTML đã render (chỉ trong phần nội dung bài).
function fixRelativeLinks(html, srcRel) {
  return html.replace(/href="([^"]+)"/g, (whole, href) => {
    const resolved = resolveRelative(href, srcRel);
    return resolved ? `href="${resolved}"` : whole;
  });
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
  const html = fixRelativeLinks(marked.parse(bodyFixed), rel);
  const title = meta.title || rel.replace(/\.md$/, "");
  const active = "/" + outRel.split("/")[0] + "/";
  const page = layout.page({
    title,
    body: `<article class="doc">${html}</article>`,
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
  body: `<h1>${layout.esc(site.name)}</h1>
<p>${layout.esc(site.description)}</p>
<h2>Mục chính</h2>
<ul>
  <li><a href="/van-ban/">Văn bản Pháp luật</a> — kho văn bản pháp luật, phân theo lĩnh vực</li>
  <li><a href="/documents/">Tài liệu Nội bộ</a> — tài liệu và quy trình nội bộ</li>
  <li><a href="/news/">Tin tức</a> — bài viết kỹ thuật</li>
</ul>`,
});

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
  body: `<h1>Tin tức Kỹ thuật &amp; Bài viết</h1>
<p>Cập nhật mới nhất, hướng dẫn và tài liệu kỹ thuật từ đội ngũ Điệp Xuân.</p>
<h2>Bài viết gần đây</h2>
<ul class="post-list">
${posts.map((p) => `  <li><a href="${p.href}">${layout.esc(p.title)}</a> <span class="post-meta">${p.date}</span></li>`).join("\n")}
</ul>`,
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
  body: `<h1>Tài liệu Nội bộ</h1>
<p>Kho lưu trữ tài liệu, báo cáo và quy trình nội bộ của Công ty TNHH Điệp Xuân.</p>
<h2>Danh sách tài liệu</h2>
<ul class="doc-list">
${docFiles.map((d) => `  <li><a href="${d.href}">${layout.esc(d.title)}</a></li>`).join("\n")}
</ul>`,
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

writeFileSync(join(DOCS, "index.html"), home, "utf8");
writeFileSync(join(DOCS, "404.html"), notFound, "utf8");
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
if (conflicts.length) {
  console.log(`\nCẢNH BÁO: ${conflicts.length} đường dẫn trùng (giữ file đầu tiên):`);
  for (const c of conflicts) console.log(`  ${c.outRel}  ← ${c.a} | ${c.b}`);
}
console.log(`Tổng file docs/: ${readdirSync(DOCS).length} mục gốc`);
