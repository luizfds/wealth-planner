// ---------------- Calm or Excalidraw (V4 styles) ----------------
// A style is a device's look for the app, like the light/dark theme in lib/theme.js:
// per device, in localStorage, applied first thing at startup (app.js) so the page never
// flashes the other one. It is deliberately NOT in `state`: it never syncs, never travels
// inside a backup, and never logs as a household change — another device keeps its own.
export var STYLE_KEY = "wealthPlanner.style";
export var STYLES = ["calm", "excalidraw"];
export function normalizeStyle(value){
  return STYLES.indexOf(value) !== -1 ? value : "calm";
}
export function applyStyle(style){
  var next = normalizeStyle(style);
  document.documentElement.setAttribute("data-style", next);
  loadExcalidrawFonts(next === "excalidraw");
}
// The sketch fonts live as base64 data URIs in src/styles/excalidraw-fonts.css
// (binary files can't ship on the text-only push route) — but the file is
// ~133 KB, so it is only linked while the Excalidraw style is active. Calm
// users never download it; switching style in Settings swaps the link live,
// and the fonts' font-display:swap means the fallback shows first, then the
// handwriting swaps in. Removing the link also unregisters the faces, so a
// Calm render can never pick them up.
var FONTS_LINK_ID = "excalidrawFonts";
function loadExcalidrawFonts(on){
  // Guarded: unit tests stub document with only documentElement.
  try{
    if(typeof document.getElementById !== "function" || !document.head) return;
    var link = document.getElementById(FONTS_LINK_ID);
    if(on && !link){
      link = document.createElement("link");
      link.id = FONTS_LINK_ID;
      link.rel = "stylesheet";
      link.href = "src/styles/excalidraw-fonts.css?v=3.449.0";
      document.head.appendChild(link);
    } else if(!on && link){
      link.remove();
    }
  }catch(e){}
}
export function getStylePref(){
  try{ return normalizeStyle(localStorage.getItem(STYLE_KEY)); }catch(e){ return "calm"; }
}
export function setStylePref(style){
  var next = normalizeStyle(style);
  try{ localStorage.setItem(STYLE_KEY, next); }catch(e){}
  applyStyle(next);
  return next;
}
