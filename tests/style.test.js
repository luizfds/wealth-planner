import "./_env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STYLE_KEY, STYLES, normalizeStyle, getStylePref, setStylePref, applyStyle } from "../src/lib/style.js";
import { settingsIndexHtml, settingsIndexRows, STYLE_OPTIONS } from "../src/components/settingsindex.js";

var root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeDocument(){
  var attrs = {};
  return { documentElement: {
    setAttribute: function(k, v){ attrs[k] = v; },
    getAttribute: function(k){ return attrs[k] || null; }
  } };
}

test("style pref: Calm is the default, anything else falls back to it", function(){
  assert.deepEqual(STYLES, ["calm", "excalidraw"]);
  assert.equal(normalizeStyle("calm"), "calm");
  assert.equal(normalizeStyle("excalidraw"), "excalidraw");
  assert.equal(normalizeStyle("apple"), "calm");
  assert.equal(normalizeStyle(""), "calm");
  assert.equal(normalizeStyle(null), "calm");
  assert.equal(normalizeStyle(undefined), "calm");
  localStorage.removeItem(STYLE_KEY);
  assert.equal(getStylePref(), "calm");
  localStorage.setItem(STYLE_KEY, "nonsense");
  assert.equal(getStylePref(), "calm");
  localStorage.setItem(STYLE_KEY, "excalidraw");
  assert.equal(getStylePref(), "excalidraw");
  localStorage.removeItem(STYLE_KEY);
});

test("style pref: setting it writes localStorage and the data-style attribute", function(){
  var keep = globalThis.document;
  globalThis.document = fakeDocument();
  try{
    localStorage.removeItem(STYLE_KEY);
    assert.equal(setStylePref("excalidraw"), "excalidraw");
    assert.equal(localStorage.getItem(STYLE_KEY), "excalidraw");
    assert.equal(document.documentElement.getAttribute("data-style"), "excalidraw");
    assert.equal(setStylePref("bogus"), "calm");
    assert.equal(localStorage.getItem(STYLE_KEY), "calm");
    assert.equal(document.documentElement.getAttribute("data-style"), "calm");
  } finally { globalThis.document = keep; localStorage.removeItem(STYLE_KEY); }
});

test("settings index: the Style row offers both styles and marks the current one", function(){
  localStorage.removeItem(STYLE_KEY);
  assert.equal(STYLE_OPTIONS.length, 2);
  assert.deepEqual(STYLE_OPTIONS.map(function(o){ return o.key; }), ["calm", "excalidraw"]);
  var html = settingsIndexHtml();
  assert.match(html, /Style/);
  assert.match(html, /data-style-pick="calm"/);
  assert.match(html, /data-style-pick="excalidraw"/);
  assert.match(html, /data-style-pick="calm" aria-pressed="true"/);
  assert.match(html, /data-style-pick="excalidraw" aria-pressed="false"/);
  localStorage.setItem(STYLE_KEY, "excalidraw");
  html = settingsIndexHtml();
  assert.match(html, /data-style-pick="excalidraw" aria-pressed="true"/);
  localStorage.removeItem(STYLE_KEY);
  // The Style row is a choice, not a fifth navigation row.
  assert.equal(settingsIndexRows().length, 4);
});

test("themes layer: embedded fonts, both themes, and the layer is last", function(){
  var css = fs.readFileSync(path.join(root, "src/styles/themes.css"), "utf8");
  // No binary font files in the repo (the push route only ships text): the
  // faces live as base64 data URIs in excalidraw-fonts.css, linked only while
  // the Excalidraw style is active — Calm users never download them.
  assert.ok(!/vendor\/fonts\/[^"]*\.woff2/.test(css), "themes.css must not reference binary font files");
  assert.match(css, /excalidraw-fonts\.css/);
  var fonts = fs.readFileSync(path.join(root, "src/styles/excalidraw-fonts.css"), "utf8");
  assert.match(fonts, /@font-face[\s\S]*?font-family:"Caveat"/);
  assert.match(fonts, /@font-face[\s\S]*?font-family:"Patrick Hand"/);
  var uris = fonts.match(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g);
  assert.ok(uris && uris.length === 2, "exactly two embedded woff2 data URIs");
  uris.forEach(function(u){
    var buf = Buffer.from(u.replace("data:font/woff2;base64,", ""), "base64");
    assert.equal(buf.subarray(0, 4).toString("ascii"), "wOF2", "embedded data is a real woff2");
  });
  assert.ok(!fonts.includes("\uFFFD"), "fonts CSS is clean UTF-8 text");
  // The loader is conditional: linked on Excalidraw, removed on Calm.
  var styleJs = fs.readFileSync(path.join(root, "src/lib/style.js"), "utf8");
  assert.match(styleJs, /excalidrawFonts/);
  assert.match(styleJs, /loadExcalidrawFonts\(next === "excalidraw"\)/);
  // Data-URI fonts need the CSP to allow them: font-src must include data:.
  var indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(indexHtml, /font-src 'self' data: https:\/\/fonts\.gstatic\.com/);
  // A handwriting fallback if the embedded data is ever absent — the style degrades, nothing breaks.
  assert.match(css, /"Segoe Print"/);
  assert.match(css, /\[data-style="excalidraw"\]/);
  assert.match(css, /\[data-style="excalidraw"\]\[data-theme="dark"\]/);
  assert.match(css, /radial-gradient\(var\(--dot\)/);
  var styles = fs.readFileSync(path.join(root, "styles.css"), "utf8");
  assert.match(styles, /@layer base, layout, components, pages, utilities, phone, themes;/);
  assert.match(styles, /@import url\("src\/styles\/themes\.css\?v=[0-9.]+"\) layer\(themes\);/);
  assert.ok(styles.indexOf("themes.css") > styles.indexOf("phone.css"), "themes layer must import last");
  assert.ok(!fs.existsSync(path.join(root, "vendor/fonts/caveat-latin.woff2")), "no binary font files left");
  assert.ok(!fs.existsSync(path.join(root, "vendor/fonts/patrick-hand-latin.woff2")));
});

test("style pref: applyStyle links the font stylesheet only in Excalidraw", function(){
  var keep = globalThis.document;
  var links = [];
  var head = { appendChild: function(el){ links.push(el); } };
  var doc = { documentElement: fakeDocument().documentElement, head: head,
    getElementById: function(id){ return links.find(function(l){ return l.id === id; }) || null; },
    createElement: function(tag){ var el = { tagName: tag }; el.remove = function(){ links = links.filter(function(l){ return l !== el; }); }; return el; } };
  globalThis.document = doc;
  try{
    applyStyle("excalidraw");
    assert.equal(links.length, 1, "one fonts link in Excalidraw");
    assert.match(links[0].href, /excalidraw-fonts\.css/);
    applyStyle("excalidraw");
    assert.equal(links.length, 1, "re-applying does not duplicate the link");
    applyStyle("calm");
    assert.equal(links.length, 0, "link removed back in Calm");
  } finally { globalThis.document = keep; }
});

// WCAG contrast of the token pairs the themes layer leaves alone (base.css):
// ink and ink-soft on paper and paper-raised, light and dark. The Excalidraw
// dotted paper is a 5–7% dot behind content, not behind text, so these are the
// numbers that decide readability in both themes.
function luminance(hex){
  var rgb = [1, 3, 5].map(function(i){ var v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b){ var x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
test("readability: ink and ink-soft pass 4.5:1 on paper in both modes", function(){
  var modes = [
    { ink: "#0f172a", soft: "#475569", paper: "#f5f6fa", raised: "#ffffff" },
    { ink: "#f1f5f9", soft: "#94a3b8", paper: "#0b0f19", raised: "#161d30" }
  ];
  modes.forEach(function(m){
    assert.ok(contrast(m.ink, m.paper) >= 4.5, "ink on paper " + contrast(m.ink, m.paper).toFixed(2));
    assert.ok(contrast(m.soft, m.paper) >= 4.5, "ink-soft on paper " + contrast(m.soft, m.paper).toFixed(2));
    assert.ok(contrast(m.ink, m.raised) >= 4.5, "ink on raised " + contrast(m.ink, m.raised).toFixed(2));
    assert.ok(contrast(m.soft, m.raised) >= 4.5, "ink-soft on raised " + contrast(m.soft, m.raised).toFixed(2));
  });
});
