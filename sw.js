// Network-first, cache-as-you-go: every online visit refreshes the cache from the network,
// and anything already cached keeps working with no network at all (this app is 100%
// client-side/localStorage already — installing it should mean it also works offline).
// The ZIP writer is loaded on demand but needs to be available for a first backup while offline.
var CACHE_NAME = "wealth-planner-cache-v1";
// Pending shared files are user input, kept separately from disposable app resources.
var SHARE_CACHE = "wealth-planner-share";
const SHARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SHARE_PREFIX = new URL("shared-files/", self.registration.scope).href;
const LEGACY_SHARE = new URL("shared-statement", self.registration.scope).href;
const LEGACY_SHARE_EXPIRY = new URL("shared-files-legacy-expiry", self.registration.scope).href;

self.addEventListener("install", function(event){
  self.skipWaiting();
  event.waitUntil(primeBackupLibrary());
});

self.addEventListener("activate", function(event){
  event.waitUntil(
    caches.keys().then(function(names){
      return Promise.all(names.filter(function(n){ return n !== CACHE_NAME && n !== SHARE_CACHE; }).map(function(n){ return caches.delete(n); }));
    }).then(cleanUpSharedFiles).then(function(){ return self.clients.claim(); })
  );
});

var SHELL_URL = new URL("index.html", self.registration.scope).href;
var ABOUT_PATH = new URL("about", self.registration.scope).pathname;
var PIP_MODEL_PATH = new URL("vendor/pip-webllm/", self.registration.scope).pathname;
var BACKUP_LIBRARY_URL = new URL("vendor/zipjs/zip-native.min.mjs", self.registration.scope).href;

function primeBackupLibrary(){
  return caches.open(CACHE_NAME).then(function(cache){
    return cache.add(new Request(BACKUP_LIBRARY_URL, { cache:"reload" }));
  }).catch(function(){});
}

// Old shares have no timestamp. Give them one grace period per app scope, without rewriting the
// files themselves: the page may be consuming and deleting them while the worker sweeps the cache.
async function cleanUpSharedFiles(){
  try {
    if(!(await caches.keys()).includes(SHARE_CACHE)) return;
    const cache = await caches.open(SHARE_CACHE);
    const now = Date.now();
    const entries = await Promise.all((await cache.keys())
      .filter(key => key.url === LEGACY_SHARE || key.url.startsWith(SHARE_PREFIX))
      .map(async key => ({ key, response:await cache.match(key) })));
    let legacyExpiry;
    if(entries.some(({ response }) => response && !response.headers.has("X-Share-Expires"))){
      const marker = await cache.match(LEGACY_SHARE_EXPIRY);
      legacyExpiry = Number(marker?.headers.get("X-Share-Expires"));
      if(!Number.isFinite(legacyExpiry) || legacyExpiry <= 0){
        legacyExpiry = now + SHARE_TTL_MS;
        await cache.put(LEGACY_SHARE_EXPIRY, new Response(null, { headers:{ "X-Share-Expires":String(legacyExpiry) } }));
      }
    }
    await Promise.all(entries.filter(({ response }) => response &&
      Number(response.headers.get("X-Share-Expires") ?? legacyExpiry) <= now).map(({ key }) => cache.delete(key)));
  } catch {
    // Cache cleanup must never stop navigation or prevent a new share.
  }
}

// "Give me a genuinely clean copy" — sent by the page when the user accepts an update banner.
// A plain reload isn't enough on its own: the version check only reads index.html, so a freshly
// deployed shell sitting alongside a still-cached src/*.js would reload into a new version number
// running old code.
//
// The page can reach CacheStorage itself, but doing it there would mean duplicating CACHE_NAME and
// SHELL_URL outside this file — and, more importantly, a bare purge deletes the cached shell that
// is the *only* thing making a reload work on a pushState'd path (/expenses/budget) when the
// network hiccups. So the purge and the re-prime happen together, here, where both names live.
self.addEventListener("message", function(event){
  if(!event.data || event.data.type !== "purge-and-reprime") return;
  var reply = function(ok){
    if(event.ports && event.ports[0]) event.ports[0].postMessage({ ok: ok });
  };
  event.waitUntil(
    caches.keys()
      .then(function(names){ return Promise.all(names.filter(function(n){ return n !== SHARE_CACHE; }).map(function(n){ return caches.delete(n); })); })
      // Straight back with a fresh shell, so the reload this is about to trigger has something to
      // fall back on even if it lands offline. Failure here is survivable — the page reloads either
      // way and the fetch handler re-caches as it goes — so it resolves rather than rejects.
      .then(function(){ return fetch(new Request(SHELL_URL, { cache: "no-store" })); })
      .then(function(response){
        if(!response || !(response.ok || response.type === "opaque")) return null;
        return caches.open(CACHE_NAME).then(function(cache){ return cache.put(SHELL_URL, response.clone()); })
          .then(primeBackupLibrary);
      })
      .then(function(){ reply(true); })
      .catch(function(){ reply(false); })
  );
});

// Share Target POSTs stay on this device. Keep batches separate so a second share
// cannot overwrite a receipt or statement still waiting for the app to pick it up.
self.addEventListener("fetch", function(event){
  if(event.request.method !== "POST" || !/\/share-target\/?$/.test(new URL(event.request.url).pathname)) return;
  event.respondWith(event.request.formData().then(async function(form){
    const files = form.getAll("statement").filter(file => typeof file !== "string");
    if(!files.length) return Response.redirect(new URL("./", self.registration.scope).href, 303);
    await cleanUpSharedFiles();
    const batch = crypto.randomUUID();
    const cache = await caches.open(SHARE_CACHE);
    const expires = String(Date.now() + SHARE_TTL_MS);
    const keys = files.map((_, index) => new URL("shared-files/" + batch + "/" + index, self.registration.scope).href);
    try{
      for(const [index, file] of files.entries()){
        await cache.put(keys[index], new Response(file, { headers:{
          "Content-Type": file.type || "application/octet-stream",
          "X-File-Name": encodeURIComponent(file.name || "Shared file"),
          "X-Share-Expires": expires
        } }));
      }
    }catch(error){
      await Promise.allSettled(keys.map(key => cache.delete(key)));
      throw error;
    }
    return Response.redirect(new URL("./?shared=" + batch, self.registration.scope).href, 303);
  }).catch(function(){ return Response.redirect(new URL("./?shareError=1", self.registration.scope).href, 303); }));
});

self.addEventListener("fetch", function(event){
  if(event.request.method !== "GET") return;
  var url = new URL(event.request.url);
  // WebLLM keeps model files in its own IndexedDB cache. Avoid storing a second copy
  // of the weight shards in the app shell cache.
  if(url.origin === self.location.origin && url.pathname.startsWith(PIP_MODEL_PATH)) return;
  // v3.75.0: the price sheet is read live or not at all. A cached copy served offline would be
  // applied as today's prices, so Google Sheets requests go straight to the network, uncached.
  if(/^https:\/\/docs\.google\.com\//.test(event.request.url)) return;
  // The landing page's uncredentialled counter should never become an offline resource.
  if(url.hostname.endsWith(".goatcounter.com") && url.pathname === "/count") return;
  var isNavigation = event.request.mode === "navigate";
  if(isNavigation && url.href.startsWith(self.registration.scope)) event.waitUntil(cleanUpSharedFiles());
  var isAbout = url.pathname === ABOUT_PATH || url.pathname === ABOUT_PATH + "/" || url.pathname === ABOUT_PATH + "/index.html";
  // fetch(event.request) alone still goes through the browser's own HTTP cache (a layer below
  // this one, governed by GitHub Pages' response headers) — so "network-first" could silently be
  // satisfied by a stale disk-cached response without this worker or the origin ever being asked,
  // which is how a shipped update can go quietly unseen even on a hard reload. Cloning with
  // cache:"no-store" forces an actual round-trip every time. (Request's mode can't be set to
  // "navigate" explicitly, so cloning a navigation request without overriding mode downgrades it
  // to "same-origin" — the standard, documented way to still add cache:"no-store" to a navigation
  // fetch inside a service worker; harmless here since this fetch never leaves the same origin.)
  var networkRequest = new Request(event.request, { cache: "no-store" });
  event.respondWith(
    fetch(networkRequest).then(function(response){
      // A same-origin stylesheet/font fetch (mode "no-cors") comes back as an opaque response —
      // status is always 0 and .ok is always false by spec, even on success, so .ok alone would
      // silently skip caching every CSS/font request. Still worth caching: we just can't inspect it.
      if(response && (response.ok || response.type === "opaque")){
        var copyForRequest = response.clone();
        // Client-side routing (nav.js pushState) means any *extensionless* path — /properties,
        // /assets/shares — is really just this same shell; a URL never actually fetched over the
        // network before (only pushState'd to) would otherwise be a guaranteed cache miss when
        // reloaded offline or when the OS relaunches the installed app to a remembered non-root
        // path. A real, separate .html file (welcome.html, 404.html) is not that — caching its
        // content under SHELL_URL would silently replace the actual app shell, breaking offline
        // navigation to every pushState'd route afterward.
        var isDistinctHtmlPage = isAbout || (/\.html$/i.test(url.pathname) && event.request.url !== SHELL_URL);
        var copyForShell = (isNavigation && !isDistinctHtmlPage) ? response.clone() : null;
        // Caching is a side effect of returning `response` below — without waitUntil(), the browser
        // is free to tear down this fetch event (and the still-pending cache write) the instant the
        // response is handed back, before cache.put() actually finishes.
        event.waitUntil(
          caches.open(CACHE_NAME).then(function(cache){
            var puts = [cache.put(event.request, copyForRequest)];
            if(copyForShell) puts.push(cache.put(SHELL_URL, copyForShell));
            return Promise.all(puts);
          })
        );
      }
      return response;
    }).catch(function(){
      return caches.match(event.request).then(function(cached){
        if(cached) return cached;
        if(isNavigation && !isAbout) return caches.match(SHELL_URL);
        return Promise.reject("offline and not cached");
      });
    })
  );
});
