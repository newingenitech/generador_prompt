/*
 * Uso:  node build.js <entrada.html> <salida.html> [dominio1,dominio2]
 * Requiere: npm install javascript-obfuscator
 */
const fs = require("fs");
const JavaScriptObfuscator = require("javascript-obfuscator");

const [, , INPUT, OUTPUT, HOSTS = ""] = process.argv;
if (!INPUT || !OUTPUT) { console.error("Uso: node build.js entrada.html salida.html [dominios]"); process.exit(1); }
const ALLOWED_HOSTS = HOSTS.split(",").map((s) => s.trim()).filter(Boolean);

let html = fs.readFileSync(INPUT, "utf8").replace(/\r\n/g, "\n");

/* ---------- 1. Guardia en tiempo de ejecución ---------- */
const GUARD = `
(function () {
  "use strict";
  var ALLOWED_HOSTS = ${JSON.stringify(ALLOWED_HOSTS)};

  function wipe(msg) {
    document.documentElement.innerHTML = '<head><meta charset="utf-8"><title>Acceso restringido</title></head>' +
      '<body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#0b1020;' +
      'color:#e5e7eb;font:16px system-ui,sans-serif;text-align:center;padding:24px">' + msg + '</body>';
  }

  // 1) Bloqueo de dominio (solo si se definieron dominios permitidos)
  if (ALLOWED_HOSTS.length && ALLOWED_HOSTS.indexOf(location.hostname) === -1) {
    wipe("Esta herramienta solo está disponible en su sitio oficial.");
    throw new Error("host");
  }

  // 2) Anti-incrustación (iframe)
  if (window.top !== window.self) {
    try { window.top.location = window.self.location; } catch (e) { wipe("Contenido no disponible en marcos."); }
    throw new Error("frame");
  }

  function inField(t) {
    try {
      if (t && t.nodeType === 3) t = t.parentElement;
      return !!(t && t.closest && t.closest("input,textarea,select,[contenteditable='true']"));
    } catch (e) { return false; }
  }
  function stop(e) { e.preventDefault(); e.stopPropagation(); return false; }

  // 3) Menú contextual, selección, arrastre
  document.addEventListener("contextmenu", function (e) { if (!inField(e.target)) return stop(e); }, true);
  document.addEventListener("selectstart", function (e) { if (!inField(e.target)) return stop(e); }, true);
  document.addEventListener("dragstart", stop, true);

  // 4) Copiar / cortar fuera de los campos de texto
  ["copy", "cut"].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      if (inField(e.target) || inField(document.activeElement)) return;
      try { e.clipboardData.setData("text/plain", ""); } catch (x) {}
      return stop(e);
    }, true);
  });

  // 5) Atajos: F12, Ctrl+Shift+I/J/C/K/E, Ctrl+U/S/P, Cmd+Opt+I/J/C/U, Ctrl+A / Ctrl+C / Ctrl+X fuera de campos
  document.addEventListener("keydown", function (e) {
    var c = e.ctrlKey || e.metaKey, s = e.shiftKey, code = e.code || "";
    var devKeys = ["KeyI", "KeyJ", "KeyC", "KeyK", "KeyE"];
    var bad =
      code === "F12" ||
      (c && s && devKeys.indexOf(code) > -1) ||
      (c && ["KeyU", "KeyS", "KeyP"].indexOf(code) > -1) ||
      (e.metaKey && e.altKey && ["KeyI", "KeyJ", "KeyC", "KeyU"].indexOf(code) > -1) ||
      (c && ["KeyA", "KeyC", "KeyX"].indexOf(code) > -1 && !inField(e.target));
    if (bad) return stop(e);
  }, true);

  // 6) Detección de DevTools abiertas (temporizador con "debugger")
  var overlay = null;
  function lock(on) {
    var box = document.querySelector(".container");
    if (on && !overlay) {
      overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;background:#0b1020;color:#e5e7eb;" +
        "display:flex;align-items:center;justify-content:center;text-align:center;font:16px system-ui,sans-serif;padding:24px";
      overlay.textContent = "Se detectaron herramientas de desarrollador. Ciérralas para continuar.";
      document.body.appendChild(overlay);
      if (box) box.style.display = "none";
    } else if (!on && overlay) {
      overlay.parentNode && overlay.parentNode.removeChild(overlay);
      overlay = null;
      if (box) box.style.display = "";
    }
  }
  function probe() {
    var t = performance.now();
    (function () {}).constructor("debugger")();
    return performance.now() - t > 120;
  }
  var coarse = false;
  try { coarse = (navigator.maxTouchPoints || 0) > 0 && matchMedia("(pointer:coarse)").matches; } catch (e) {}
  if (!coarse) setInterval(function () { lock(probe()); }, 1500);
})();
`;

/* ---------- 2. Extraer y ofuscar el script principal ---------- */
const sStart = html.indexOf("<script>");
const sEnd = html.lastIndexOf("</script>");
if (sStart < 0 || sEnd < 0) throw new Error("No se encontró el <script> principal");
const appJs = html.slice(sStart + 8, sEnd);

const combined = GUARD + "\n(function(){\n" + appJs + "\n})();";

const obf = JavaScriptObfuscator.obfuscate(combined, {
  compact: true,
  target: "browser",
  renameGlobals: false,
  identifierNamesGenerator: "hexadecimal",
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.2,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.8,
  rotateStringArray: true,
  shuffleStringArray: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersType: "function",
  numbersToExpressions: true,
  simplify: true,
  splitStrings: false,
  transformObjectKeys: false,
  selfDefending: true,
  debugProtection: true,
  debugProtectionInterval: 4000,
  disableConsoleOutput: true,
  unicodeEscapeSequence: false,
}).getObfuscatedCode();

/* ---------- 3. CSS de protección ---------- */
const PROTECT_CSS = `
html, body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
input, textarea, select { -webkit-user-select: text; user-select: text; }
img { -webkit-user-drag: none; user-drag: none; pointer-events: none; }
@media print { html { display: none !important; } }
`;

/* ---------- 4. Meta tags (CSP, robots, referrer) ---------- */
const CSP = [
  "default-src 'none'",
  "img-src data:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "connect-src https://generativelanguage.googleapis.com https://api.openai.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const METAS =
  `<meta http-equiv="Content-Security-Policy" content="${CSP}" />\n` +
  `  <meta name="robots" content="noindex,nofollow,noarchive,nosnippet" />\n` +
  `  <meta name="referrer" content="no-referrer" />\n  `;

/* ---------- 5. Ensamblar ---------- */
html = html.slice(0, sStart) + "<script>" + obf + html.slice(sEnd);
html = html.replace(/<!--[\s\S]*?-->/g, "");                       // comentarios HTML
html = html.replace(/<style>([\s\S]*?)<\/style>/, (_, css) => {    // minificar CSS
  const min = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
  return "<style>" + min + " " + PROTECT_CSS.replace(/\s+/g, " ").trim() + "</style>";
});
html = html.replace("<head>", "<head>\n  " + METAS);
html = html.replace(/\n{2,}/g, "\n");

fs.writeFileSync(OUTPUT, html);
console.log("OK ->", OUTPUT, (Buffer.byteLength(html) / 1024).toFixed(1) + " KB", "| dominios:", ALLOWED_HOSTS.join(",") || "(sin restricción)");
