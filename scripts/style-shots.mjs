// Style screenshots (V4 styles) — Today, Money, Accounts and Plan in Calm and
// Excalidraw, light and dark, at 390px, on the demo household, into
// ~/workspace/your_files/v4-styles-screenshots/<style>/<page>-390-<scheme>.png.
// Run: node scripts/style-shots.mjs (needs playwright, as journeys/smoke do).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.env.HOME || "~", "workspace/your_files/v4-styles-screenshots");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const server = http.createServer((req, res) => {
  var p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if(p.endsWith("/")) p += "index.html";
  var file = path.join(root, p);
  if(!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await Promise.race([
  new Promise(r => server.listen(0, "127.0.0.1", r)),
  new Promise((_, rej) => setTimeout(() => rej(new Error("listen timed out — loopback wedged, retry")), 15000))
]);
const base = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/home/hatch/.cache/ms-playwright/chromium-1194/chrome-linux/chrome" });
const PAGES = [["today", "dashboard"], ["money", "expenses"], ["accounts", "networth"], ["plan", "plan"]];
for(const style of ["calm", "excalidraw"]){
  for(const scheme of ["light", "dark"]){
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
    await ctx.addInitScript(s => {
      localStorage.setItem("wealthPlanner.hasSeenIntro", "1");
      localStorage.setItem("wealthPlanner.tour", "skipped");
      localStorage.setItem("wealthPlanner.modeOffer", "done");
      localStorage.setItem("wealthPlanner.mode", "advanced");
      localStorage.setItem("wealthPlanner.style", s);
    }, style);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base + "/index.html?mock=1");
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-wp-ready") && document.documentElement.hasAttribute("data-wp-settled"), null, { timeout: 60000 });
    await page.waitForTimeout(400);
    for(const [name, id] of PAGES){
      await page.evaluate(p => { var b = document.querySelector('[data-page="' + p + '"]'); if(b) b.click(); }, id);
      await page.waitForTimeout(600);
      var dir = path.join(out, style);
      fs.mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, name + "-390-" + scheme + ".png"), fullPage: true });
      if(errors.length) throw new Error("page errors in " + style + "/" + scheme + "/" + name + ": " + errors.join("; "));
    }
    await ctx.close();
    console.log(style, scheme, "done");
  }
}
await browser.close();
server.close();
console.log("shots in " + out);
