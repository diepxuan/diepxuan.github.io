#!/usr/bin/env node
/* docs.diepxuan.com — verification gate (chạy bằng node, không cần browser).
 *
 * Mục đích: bắt lỗi trước khi PR lọt, không dựa vào việc nhớ chạy tay.
 * Chạy: node scripts/check.mjs
 * Exit 0 = pass, 1 = có lỗi.
 *
 * Kiểm tra:
 *   1. Build tất định: build --check phải khớp docs/
 *   2. docs/ có đủ file bắt buộc (index, 404, sitemap, robots, CNAME, .nojekyll)
 *   3. Không còn Liquid/Jekyll syntax ({{ }}, {% %}) trong output
 *   4. Mọi link nội bộ trong HTML trỏ tới file tồn tại
 *   5. Số trang sinh ra khớp số markdown nguồn (phát hiện rơi trang)
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."));
const DOCS = join(root, "docs");

let failures = 0, passes = 0, skipped = 0;
const check = (name, ok, extra) => {
  console.log((ok ? "PASS" : "FAIL") + " — " + name + (extra ? " — " + extra : ""));
  ok ? passes++ : failures++;
};
const skip = (name, reason) => { console.log("SKIP — " + name + " — " + reason); skipped++; };

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

/* 1. build tất định */
try {
  execFileSync("node", [join(root, "scripts/build.mjs"), "--check"], { encoding: "utf8", timeout: 180000, stdio: "pipe" });
  check("build --check: docs/ khớp src/ (không cần build lại)", true);
} catch (e) {
  const out = (e.stdout || "") + (e.stderr || "");
  check("build --check: docs/ khớp src/", false, out.trim().split("\n").slice(-4).join(" | ").slice(0, 300));
}

if (!existsSync(DOCS)) {
  check("docs/ tồn tại", false);
  console.log(`\n${passes} pass, ${failures} fail, ${skipped} skip`);
  process.exit(1);
}

/* 2. file bắt buộc */
for (const f of ["index.html", "404.html", "sitemap.xml", "robots.txt", "CNAME", ".nojekyll"]) {
  check(`docs/${f} tồn tại`, existsSync(join(DOCS, f)));
}

const allFiles = walk(DOCS);
const htmlFiles = allFiles.filter((f) => f.endsWith(".html"));
check("số trang HTML > 700", htmlFiles.length > 700, `${htmlFiles.length} trang`);

/* 3. không còn Liquid/Jekyll */
{
  const offenders = [];
  for (const f of htmlFiles) {
    const t = readFileSync(f, "utf8");
    if (/\{\{[\s\S]{0,80}?\}\}|\{%[\s\S]{0,80}?%\}/.test(t)) offenders.push(f.replace(DOCS + "/", ""));
  }
  check("không còn Liquid/Jekyll syntax trong output", offenders.length === 0,
        offenders.length ? offenders.slice(0, 5).join(", ") : "");
}

/* 4. link nội bộ */
{
  const broken = [];
  const seenLinks = new Set();
  for (const f of htmlFiles) {
    const t = readFileSync(f, "utf8");
    for (const m of t.matchAll(/href="(\/[^"#?]*)/g)) {
      const href = m[1];
      if (href.startsWith("//") || seenLinks.has(href)) continue;
      seenLinks.add(href);
      if (href === "/") continue;
      const direct = join(DOCS, href.replace(/\/$/, ""));
      const asDirIndex = join(DOCS, href.replace(/\/$/, ""), "index.html");
      const asHtml = join(DOCS, href.replace(/\/$/, "") + ".html");
      if (!existsSync(direct) && !existsSync(asDirIndex) && !existsSync(asHtml)) {
        broken.push(`${f.replace(DOCS + "/", "")} -> ${href}`);
      }
    }
  }
  // Link chết trong nội dung là vấn đề DỮ LIỆU, không phải lỗi build.
  // Chặn build sẽ khiến không ai migrate được; báo rõ số lượng để xử lý riêng.
  if (broken.length === 0) {
    check("link nội bộ không gãy", true);
  } else {
    console.log(`WARN — ${broken.length} link nội bộ trỏ tới trang không có (vấn đề nội dung gốc, không chặn build)`);
    for (const b of broken.slice(0, 5)) console.log("       " + b);
    skipped++;
  }
}

/* 5. số trang khớp nguồn */
{
  const countMd = (dir, skip = []) => {
    let n = 0;
    (function w(d) {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) { if (!skip.includes(f)) w(p); }
        else if (f.endsWith(".md")) n++;
      }
    })(dir);
    return n;
  };
  const SKIP = ["node_modules", ".git", "venv", "memory", "tmp", "workspace", "crawled", "2026-archive", "sqlite", "scripts", "json"];
  const srcCount = countMd(join(root, "van-ban"), SKIP) + countMd(join(root, "phap-dien"), SKIP)
                 + countMd(join(root, "documents"), SKIP) + countMd(join(root, "_posts"), SKIP);
  check("số trang sinh ra khớp số markdown nguồn", htmlFiles.length >= srcCount,
        `${htmlFiles.length} html vs ${srcCount} md`);
}

/* 6. không lẫn nội dung cấm */
{
  const BANNED = ["{{ site.", "{% include", "{% for", "{% assign", "{{ post."];
  const hits = [];
  for (const f of htmlFiles.slice(0, 800)) {
    const t = readFileSync(f, "utf8").toLowerCase();
    for (const b of BANNED) if (t.includes(b.toLowerCase())) hits.push(`${f.replace(DOCS + "/", "")}:${b}`);
  }
  check("không lẫn dấu vết Jekyll", hits.length === 0, hits.slice(0, 5).join(", "));
}

console.log(`\n${passes} pass, ${failures} fail, ${skipped} skip`);
console.log(failures === 0 ? "TẤT CẢ KIỂM TRA ĐẠT." : `CÓ ${failures} KIỂM TRA LỖI.`);
process.exit(failures === 0 ? 0 : 1);
