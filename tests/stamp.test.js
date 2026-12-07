import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { appVersion, moduleFiles, stampedIndex, stampProblems, withScriptHashes } from "../scripts/stamp.mjs";

// The release stamps every module after a merge (scripts/release.mjs → npm run stamp); a pull request doesn't, so a
// release never conflicts with the PRs still open. What a PR can't leave for the release is checked here.
test("the viewport lets the layout shrink above the keyboard", function(){
  var html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  var meta = /<meta name="viewport" content="([^"]+)">/.exec(html)[1];
  assert.ok(meta.includes("interactive-widget=resizes-content"), "the keyboard must resize the layout, not cover it: " + meta);
});

test("index.html and styles.css load nothing stale, missing or blocked", function(){
  var html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  var css = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.deepEqual(stampProblems(html, css, appVersion(html), moduleFiles()), [], "fix these — an inline script's hash: npm run stamp -- --hashes");
});

test("welcome.html allows its hashed import script and local connections", function(){
  const html = fs.readFileSync(new URL("../welcome.html", import.meta.url), "utf8");
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  assert.ok(policy && policy.index < html.indexOf("<script"));
  assert.match(policy[1], /; script-src 'self'(?: 'sha256-[\w+/=]+')+;/);
  assert.match(policy[1], /; connect-src 'self';/);
  assert.equal(withScriptHashes(html), html, "run npm run stamp -- --hashes after editing the import script");
});

test("what a pull request has to get right without stamping", function(){
  var v = "1.2.3", files = ["src/app.js", "src/state.js"];
  var base = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'">\n<p class="app-version"><span class="app-version-num">v1.2.3</span></p>\n<link rel="stylesheet" href="styles.css">\n<script type="module" src="src/app.js"></script>';
  var stamped = stampedIndex(base, v, files), css = '@import url("src/styles/base.css?v=1.2.3") layer(base);\n@import url("src/styles/new.css") layer(pages);';
  assert.deepEqual(stampProblems(stamped, css, v, files), [], "a stamped page is fine");
  assert.deepEqual(stampProblems(stamped, css, v, files.concat(["src/new.js"])), [], "a new module, not yet in the map, waits for the release");
  assert.match(stampProblems(stamped, css, v, ["src/app.js"]).join(), /lists src\/state\.js, which doesn't exist/);
  assert.match(stampProblems(stamped.replace("</p>", "</p><script>go()</script>"), css, v, files).join(), /inline <script> isn't allowed/);
  assert.deepEqual(stampProblems(withScriptHashes(stamped.replace("</p>", "</p><script>go()</script>")), css, v, files), [], "--hashes allows it");
  assert.match(stampProblems(stamped, css, "1.2.4", files).join(), /maps src\/app\.js to \.\/src\/app\.js\?v=1\.2\.3, not v1\.2\.4/);
  assert.match(stampProblems(stamped, css.replace("base.css?v=1.2.3", "base.css?v=1.0.0"), v, files).join(), /styles\.css imports src\/styles\/base\.css\?v=1\.0\.0/);
});

test("the import map maps each module to one versioned URL", function(){
  var out = stampedIndex('<p class="app-version"><span class="app-version-num">v1.2.3</span></p>\n<link rel="stylesheet" href="styles.css">\n<script type="module" src="src/app.js"></script>', "1.2.3", ["src/app.js", "src/state.js"]);
  var map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(out)[1]);
  assert.deepEqual(map.imports, { "./src/app.js": "./src/app.js?v=1.2.3", "./src/state.js": "./src/state.js?v=1.2.3" });
  assert.match(out, /src="src\/app\.js\?v=1\.2\.3"/);
  assert.match(out, /href="styles\.css\?v=1\.2\.3"/);
  assert.ok(out.indexOf("importmap") < out.indexOf('type="module"'), "the map comes before the module script");
  assert.deepEqual(out.match(/<link rel="modulepreload" href="[^"]+">/g), ['<link rel="modulepreload" href="./src/app.js?v=1.2.3">', '<link rel="modulepreload" href="./src/state.js?v=1.2.3">']);
  assert.ok(out.indexOf("importmap") < out.indexOf("modulepreload"), "the map comes before the preloads");
  assert.equal(stampedIndex(out, "1.2.4", ["src/app.js"]).match(/type="importmap"/g).length, 1, "re-stamping replaces, never adds");
});

// A deep link is served this same shell, so a relative URL would resolve against the route
// (v3.410.0: /expenses/src/app.js 404'd and the app never booted). The inline script in
// <head> points every relative URL at the app root instead, worked out from the address
// itself — so it holds on the Pages subpath, locally, and on a githack preview. Run the
// script itself, against a path table, rather than re-stating its rules here.
function deepLinkBase(pathname){
  var html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  var re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g, m, code = null;
  while((m = re.exec(html))) if(m[1].indexOf("ROUTE_HEADS") !== -1) code = m[1];
  assert.ok(code, "no <base> script in index.html");
  var href = null;
  var document = { createElement: function(){ return {}; }, head: { appendChild: function(el){ href = el.href; } } };
  new Function("location", "document", code)({ pathname: pathname }, document);
  return href;
}

test("a deep link's <base> is the app root on every host", function(){
  var cases = [
    ["/", "/"], ["/index.html", "/"],
    ["/wealth-planner/", "/wealth-planner/"], ["/wealth-planner/index.html", "/wealth-planner/"],
    ["/dashboard", "/"], ["/wealth-planner/dashboard", "/wealth-planner/"],
    ["/expenses/spending", "/"], ["/wealth-planner/expenses/spending", "/wealth-planner/"],
    ["/luizfds/wealth-planner/main/expenses/spending", "/luizfds/wealth-planner/main/"],
    ["/luizfds/wealth-planner/main/index.html", "/luizfds/wealth-planner/main/"],
    ["/detail/asset/demo-shares", "/"], ["/wealth-planner/detail/asset/demo-shares", "/wealth-planner/"],
    ["/reports/budget", "/"], ["/wealth-planner/reports/networth", "/wealth-planner/"],
    ["/typo", "/"], ["/wealth-planner/typo", "/wealth-planner/"],
    ["/wealth-planner/about/", "/wealth-planner/about/"]
  ];
  cases.forEach(function(c){ assert.equal(deepLinkBase(c[0]), c[1], c[0]); });
});

test("the deep link's route heads match nav.js PAGES", function(){
  var html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  var heads = /const ROUTE_HEADS = \[([^\]]+)\]/.exec(html)[1].match(/"([^"]+)"/g).map(function(s){ return s.slice(1, -1); });
  var nav = fs.readFileSync(new URL("../src/components/nav.js", import.meta.url), "utf8");
  var pages = /var PAGES = \[([\s\S]*?)\];/.exec(nav)[1].match(/id: "([^"]+)"/g).map(function(s){ return s.slice(5, -1); });
  assert.deepEqual(heads.slice().sort(), pages.slice().sort(), "a page added to nav.js needs adding to ROUTE_HEADS in index.html");
});
