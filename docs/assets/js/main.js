/* ==========================================================================
   docs.diepxuan.com — script dùng chung
   Port từ diepxuan.com/src/assets/js/main.js:
     - Năm hiện tại ở footer
     - Menu mobile (thuộc tính data-open, aria-expanded)
   Viết ES5 trong IIFE, không inline event handler, để bật được CSP chặt.
   ========================================================================== */

(function () {
  "use strict";

  function setupCurrentYear() {
    var nodes = document.querySelectorAll("[data-current-year]");
    if (!nodes.length) return;
    var year = String(new Date().getFullYear());
    Array.prototype.forEach.call(nodes, function (node) {
      node.textContent = year;
    });
  }

  function setupNavToggle() {
    var toggle = document.querySelector(".dx-nav__toggle");
    var list = document.querySelector(".dx-nav__list");
    if (!toggle || !list) return;

    toggle.addEventListener("click", function () {
      var open = list.getAttribute("data-open") === "true";
      list.setAttribute("data-open", open ? "false" : "true");
      toggle.setAttribute("aria-expanded", open ? "false" : "true");
    });
  }

  function init() {
    setupCurrentYear();
    setupNavToggle();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
