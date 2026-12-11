// Progressive enhancement only — every page works without this file.
(function () {
  "use strict";

  // Copy-link buttons: <button data-copy-target="input-id"> or data-copy="text"
  document.querySelectorAll("[data-copy-target],[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var text = btn.getAttribute("data-copy") || "";
      var targetId = btn.getAttribute("data-copy-target");
      if (targetId) {
        var el = document.getElementById(targetId);
        if (el) text = el.value || el.textContent || text;
      }
      // Turn a path-only share URL into an absolute one.
      if (text && text.charAt(0) === "/") text = window.location.origin + text;
      var status = document.querySelector("[data-copy-status]");
      function done(ok) {
        if (status) status.textContent = ok ? "Link copied to clipboard." : "Copy failed — select the link and copy it manually.";
        var original = btn.textContent;
        btn.textContent = ok ? "Copied!" : "Copy failed";
        setTimeout(function () { btn.textContent = original; }, 1800);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        var ta = document.createElement("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        done(ok);
      }
    });
  });

  // Form loading state: disable submit + show progress text while the agent works.
  document.querySelectorAll("form[data-loading]").forEach(function (form) {
    form.addEventListener("submit", function () {
      var btn = form.querySelector("button[type=submit],input[type=submit]");
      if (btn) {
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        if (btn.tagName === "BUTTON") btn.textContent = form.getAttribute("data-loading") || "Working…";
      }
    });
  });

  // Confirm destructive actions (e.g. watchlist delete).
  document.querySelectorAll("form[data-confirm]").forEach(function (form) {
    form.addEventListener("submit", function (event) {
      if (!window.confirm(form.getAttribute("data-confirm"))) event.preventDefault();
    });
  });

  // Expand / collapse all raw-response <details> blocks.
  document.querySelectorAll("[data-details-toggle]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var open = btn.getAttribute("data-details-toggle") === "open";
      document.querySelectorAll("details.raw-json").forEach(function (d) { d.open = open; });
    });
  });

  // When arriving via a #raw-… anchor, open that raw JSON block automatically.
  function openAnchoredRaw() {
    if (!window.location.hash) return;
    var el = document.querySelector(window.location.hash);
    if (el) {
      var details = el.querySelector("details.raw-json");
      if (details) details.open = true;
    }
  }
  window.addEventListener("hashchange", openAnchoredRaw);
  openAnchoredRaw();
})();
