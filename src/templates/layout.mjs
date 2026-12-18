/* docs.diepxuan.com — layout dùng chung cho mọi trang (build-time).
 *
 * Nguyên tắc: module chạy bằng Node lúc build, KHÔNG phải runtime dependency.
 * Output là HTML tĩnh trong docs/.
 *
 * Nguồn (src/):
 *   src/assets/     CSS, icon
 *   src/data/       site.json (metadata site)
 *   src/templates/  layout dùng chung (file này)
 *
 * Output (docs/): toàn bộ site tĩnh, GitHub Pages phục vụ từ /docs.
 */

export const ORIGIN = "https://docs.diepxuan.com";
export const SITE_NAME = "Tài liệu Điệp Xuân";

export function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* Menu chính: giữ đúng cấu trúc site cũ. */
const NAV = [
  { href: "/", label: "Trang chủ" },
  { href: "/news/", label: "Tin tức" },
  { href: "/documents/", label: "Văn bản Nội bộ" },
  { href: "/van-ban/", label: "Văn bản Pháp luật" },
];

const LOGO_SVG = `<svg class="logo-icon" width="24" height="24" viewBox="34.85 0 1920.95 1989" fill="currentColor" aria-hidden="true"><path d="M8405 19767 c-1705 -875 -2873 -1816 -3567 -2877 -927 -1416 -952 -2996 -73 -4750 359 -716 867 -1459 1593 -2329 86 -102 258 -305 382 -451 1095 -1282 1560 -1916 1906 -2600 319 -627 458 -1183 441 -1750 -29 -938 -368 -1831 -965 -2545 -182 -217 -484 -496 -722 -665 -232 -166 -558 -347 -800 -444 -813 -328 -1681 -380 -2565 -154 -532 135 -1011 369 -1445 704 -142 110 -440 404 -550 544 -382 483 -607 1040 -671 1659 -15 142 -6 469 16 606 94 595 384 1131 861 1595 574 557 1323 924 2119 1036 84 12 197 18 379 19 l258 1 24 59 c13 32 22 60 20 62 -10 11 -382 24 -516 18 -672 -27 -1267 -178 -1851 -471 -1253 -627 -2174 -1832 -2315 -3028 -34 -288 -11 -717 57 -1076 306 -1602 1552 -2670 3393 -2910 143 -18 210 -20 744 -20 563 0 594 1 762 24 1659 227 3165 1244 4004 2705 327 568 540 1195 620 1826 66 519 39 1128 -74 1636 -120 539 -224 846 -421 1239 -312 623 -722 1198 -1640 2300 -296 355 -337 403 -719 821 -664 727 -1064 1241 -1401 1799 -112 187 -315 586 -389 765 -488 1192 -459 2319 90 3440 286 584 678 1118 1240 1689 529 537 1143 1041 1874 1538 88 59 155 108 150 108 -5 0 -117 -56 -249 -123z"/></svg>`;

function navHtml(active) {
  const items = NAV.map((n) => {
    const isActive = n.href === "/" ? active === "/" : active.startsWith(n.href);
    return `<a href="${n.href}" class="nav-item${isActive ? " active" : ""}">${esc(n.label)}</a>`;
  }).join("\n        ");
  return `<nav class="site-nav">
  <div class="nav-container">
    <a href="/" class="nav-logo">${LOGO_SVG}<span class="logo-text">${esc(SITE_NAME)}</span></a>
    <div class="nav-menu">
        ${items}
    </div>
  </div>
</nav>`;
}

/**
 * Trang HTML đầy đủ.
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.body      HTML nội dung đã render
 * @param {string} [o.description]
 * @param {string} [o.active]  đường dẫn để tô đậm menu
 * @param {string} [o.canonical]
 * @param {string} [o.extraHead] thẻ <head> bổ sung (JSON-LD, ...)
 */
export function page({ title, body, description = "", active = "/", canonical = "", extraHead = "" }) {
  const fullTitle = title ? `${esc(title)} | ${esc(SITE_NAME)}` : esc(SITE_NAME);
  const desc = description ? `<meta name="description" content="${esc(description)}">` : "";
  const canon = canonical ? `<link rel="canonical" href="${esc(ORIGIN + canonical)}">` : "";
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${fullTitle}</title>
${desc}
${canon}
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
<link rel="icon" type="image/x-icon" href="/assets/favicon.ico">
<link rel="apple-touch-icon" href="/assets/favicon.svg">
<link rel="stylesheet" href="/assets/css/main.css">
${extraHead}
</head>
<body>
${navHtml(active)}
<div class="container">
  <div class="content">
${body}
  </div>
</div>
<footer>
  <div class="footer-content">
    <div>
      <div class="copyright">&copy; ${new Date().getFullYear()} Diep Xuan Company. All rights reserved.</div>
      <div class="copyright" style="margin-top:0.25rem;font-size:0.75rem">Documentation powered by GitHub Pages</div>
    </div>
    <div class="footer-links">
      <a href="/">Trang chủ</a>
      <a href="/news/">Tin tức</a>
      <a href="/documents/">Tài liệu</a>
      <a href="/van-ban/">Văn bản pháp luật</a>
      <a href="https://github.com/diepxuan" target="_blank" rel="noopener">GitHub</a>
    </div>
  </div>
</footer>
</body>
</html>
`;
}

export function notFound() {
  return page({
    title: "Không tìm thấy trang",
    active: "/__none__",
    extraHead: '<meta name="robots" content="noindex, follow">',
    body: `<h1>404 — Không tìm thấy trang</h1>
<p>Đường dẫn bạn mở không tồn tại hoặc đã được di chuyển.</p>
<p><a href="/">Về trang chủ</a> · <a href="/van-ban/">Văn bản pháp luật</a></p>`,
  });
}
