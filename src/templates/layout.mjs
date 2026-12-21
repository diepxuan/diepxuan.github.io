/* docs.diepxuan.com — layout dùng chung cho mọi trang (build-time).
 *
 * Kiến trúc port từ diepxuan.com (src/index.html + assets/js/main.js):
 *   skip-link → header (logo + nav aria-current) → main → footer sáng.
 * Giữ cùng design tokens --dx-* và cùng markup lớp dx-* để hai site đồng bộ.
 *
 * Nguồn (src/):
 *   src/assets/     CSS (style.css), JS (main.js), img/logo-diep-xuan.svg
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
  { href: "/phap-dien/", label: "Bộ Pháp điển" },
];

const LOGO_SRC = "/assets/img/logo-diep-xuan.svg";

function navHtml(active) {
  const items = NAV.map((n) => {
    const isActive = n.href === "/" ? active === "/" : active.startsWith(n.href);
    const cur = isActive ? ' aria-current="page"' : "";
    return `<li><a class="dx-nav__link" href="${n.href}"${cur}>${esc(n.label)}</a></li>`;
  }).join("\n          ");
  return `<a class="dx-skip-link" href="#main">Bỏ qua điều hướng</a>

<header class="dx-header">
  <div class="dx-container dx-header__inner">
    <a class="dx-logo" href="/">
      <img class="dx-logo__img" src="${LOGO_SRC}" alt="" aria-hidden="true" width="40" height="40">
      <span>${esc(SITE_NAME)}</span>
    </a>

    <button class="dx-nav__toggle" type="button" aria-expanded="false" aria-controls="dx-nav">
      Menu
    </button>

    <nav id="dx-nav" aria-label="Điều hướng chính">
      <ul class="dx-nav__list" data-open="false">
          ${items}
      </ul>
    </nav>
  </div>
</header>`;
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
  // Trang chu: title trung SITE_NAME -> khong lap "X | X"
  const t = String(title || "").trim();
  const fullTitle = !t || t.toLowerCase() === SITE_NAME.toLowerCase()
    ? esc(SITE_NAME)
    : `${esc(t)} | ${esc(SITE_NAME)}`;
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
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="stylesheet" href="/assets/css/style.css">
${extraHead}
</head>
<body>
${navHtml(active)}

<main id="main">
${body}
</main>

<footer class="dx-footer">
  <div class="dx-container dx-footer__inner">
    <p>&copy; <span data-current-year>${new Date().getFullYear()}</span> Công ty TNHH Điệp Xuân.</p>
    <ul class="dx-footer__links">
      <li><a href="/">Trang chủ</a></li>
      <li><a href="/news/">Tin tức</a></li>
      <li><a href="/documents/">Tài liệu</a></li>
      <li><a href="/van-ban/">Văn bản pháp luật</a></li>
      <li><a href="https://github.com/diepxuan" target="_blank" rel="noopener">GitHub</a></li>
    </ul>
  </div>
</footer>

<script src="/assets/js/main.js"></script>
</body>
</html>
`;
}

export function notFound() {
  return page({
    title: "Không tìm thấy trang",
    active: "/__none__",
    extraHead: '<meta name="robots" content="noindex, follow">',
    body: `<section class="dx-section">
  <div class="dx-container">
    <h1 class="dx-h1">404 — Không tìm thấy trang</h1>
    <p class="dx-subtitle">Đường dẫn bạn mở không tồn tại hoặc đã được di chuyển.</p>
    <div class="dx-actions">
      <a class="dx-btn dx-btn--primary" href="/">Về trang chủ</a>
      <a class="dx-btn dx-btn--ghost" href="/van-ban/">Văn bản pháp luật</a>
    </div>
  </div>
</section>`,
  });
}
