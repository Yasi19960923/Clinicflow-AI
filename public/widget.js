/*! ClinicFlow AI website chat embed. Usage:
 *  <script src="https://YOUR-APP/widget.js" data-clinic="your-clinic-slug" async></script>
 * Renders a floating button that opens the chat in a sandboxed iframe.
 * The host page must be listed in WIDGET_ALLOWED_ORIGINS for framing.
 */
(function () {
  var s = document.currentScript; if (!s) return;
  var slug = s.getAttribute("data-clinic"); if (!slug || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) return;
  var base = new URL(s.src).origin;
  var lang = (document.documentElement.lang || "en").slice(0, 2) === "ar" ? "ar" : "en";
  var btn = document.createElement("button");
  btn.type = "button"; btn.setAttribute("aria-label", "Open chat"); btn.setAttribute("aria-expanded", "false");
  btn.style.cssText = "position:fixed;bottom:16px;right:16px;width:56px;height:56px;border-radius:50%;border:0;background:#0F766E;color:#fff;box-shadow:0 10px 25px rgba(15,23,42,.25);cursor:pointer;z-index:2147483646;font:600 22px system-ui";
  btn.textContent = "\u{1F4AC}";
  var frame = null;
  btn.onclick = function () {
    if (!frame) {
      frame = document.createElement("iframe");
      frame.src = base + "/widget/" + slug + "?lang=" + lang;
      frame.title = "Clinic chat";
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
      frame.style.cssText = "position:fixed;bottom:84px;right:16px;width:min(380px,calc(100vw - 32px));height:min(600px,calc(100vh - 110px));border:1px solid #E2E8F0;border-radius:16px;box-shadow:0 20px 50px rgba(15,23,42,.25);z-index:2147483647;background:#fff";
      document.body.appendChild(frame);
    } else frame.style.display = frame.style.display === "none" ? "block" : "none";
    btn.setAttribute("aria-expanded", frame.style.display === "none" ? "false" : "true");
  };
  document.body.appendChild(btn);
})();
