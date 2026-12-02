/* تطبيق القراءة — Service Worker v25 (starred vocabulary practice)
   - يحتفظ بكاش الصوت الحالي حتى لا يجبر المستخدم على تنزيل الحزم من جديد.
   - يضيف ميزة النجوم عن طريق تحميل src/stars.js مع صفحة التطبيق.
   - تبقى تحديثات الملفات والتنقلات network-first، والصوت المسجل في كاشه المخصص. */

var VERSION = "v25";
var SHELL_CACHE = "reading-shell-" + VERSION;
/* Audio cache stays v19 on purpose: bumping it would delete ~250 MB of
   downloaded Obelisk audio and force a full re-download. */
var AUDIO_CACHE = "tw-audio-v19";

var SHELL_FILES = [
  "./",
  "./index.html",
  "./src/stars.js",
  "./data/stories.js",
  "./data/bank.js",
  "./data/conv.js",
  "./data/exams.js",
  "./data/grammar.js",
  "./manifest.webmanifest",
  "./assets/manifest.webmanifest",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png",
  "./assets/icons/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      /* index.html bypasses the browser HTTP cache so each shell update is fresh. */
      var fresh = SHELL_FILES.map(function (url) {
        return (url === "./" || url === "./index.html")
          ? new Request(url, { cache: "reload" })
          : url;
      });
      return cache.addAll(fresh);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== SHELL_CACHE && key !== AUDIO_CACHE) return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* The index is too large to duplicate into a second maintained HTML file.
   Inject the small feature module into navigation responses and cached offline
   navigation responses, without changing the source index.html. */
function injectStarModule(response) {
  if (!response || !response.ok) return response;
  return response.text().then(function (html) {
    if (html.indexOf("src/stars.js") !== -1) {
      return new Response(html, { status: response.status, statusText: response.statusText, headers: response.headers });
    }
    var tag = '<script defer src="./src/stars.js"></script>';
    var closeBody = /<\/body\s*>/i;
    html = closeBody.test(html) ? html.replace(closeBody, tag + "</body>") : html + tag;
    var headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(html, { status: response.status, statusText: response.statusText, headers: headers });
  });
}

/* Network-first for pages and data, with a cached fallback while offline. */
function networkFirst(request, cacheName) {
  return fetch(request).then(function (response) {
    if (response && response.ok) {
      var copy = response.clone();
      caches.open(cacheName).then(function (cache) { cache.put(request, copy); });
    }
    return request.mode === "navigate" ? injectStarModule(response) : response;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) {
      if (hit) return request.mode === "navigate" ? injectStarModule(hit) : hit;
      if (request.mode === "navigate") {
        return caches.match("./index.html").then(injectStarModule);
      }
      return hit;
    });
  });
}

/* Stale-while-revalidate for static visual assets. */
function staleWhileRevalidate(request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(request).then(function (response) {
        if (response && response.ok) cache.put(request, response.clone());
        return response;
      }).catch(function () { return hit; });
      return hit || network;
    });
  });
}

/* Audio bundles are stored whole; Range responses are sliced from the cached
   file because Cache API cannot store HTTP 206 responses. */
function parseRange(header, total) {
  var match = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!match) return null;
  var start, end;
  if (match[1] === "" && match[2] !== "") {
    var suffix = parseInt(match[2], 10);
    if (isNaN(suffix) || suffix <= 0) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = match[1] === "" ? 0 : parseInt(match[1], 10);
    end = match[2] === "" ? total - 1 : parseInt(match[2], 10);
    if (isNaN(start) || isNaN(end) || start > end || start >= total) return null;
    if (end >= total) end = total - 1;
  }
  return { start: start, end: end };
}

function audioContentType(url) {
  return url.indexOf(".opus") !== -1 ? "audio/ogg" : "audio/mpeg";
}

function serveFromBuffer(response, rangeHeader, url) {
  return response.arrayBuffer().then(function (buffer) {
    var total = buffer.byteLength;
    var contentType = audioContentType(url || "");
    if (!rangeHeader) {
      return new Response(buffer, { status: 200, headers: {
        "Content-Type": contentType,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes"
      } });
    }
    var range = parseRange(rangeHeader, total);
    if (!range) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
    var slice = buffer.slice(range.start, range.end + 1);
    return new Response(slice, { status: 206, headers: {
      "Content-Type": contentType,
      "Content-Length": String(range.end - range.start + 1),
      "Content-Range": "bytes " + range.start + "-" + range.end + "/" + total,
      "Accept-Ranges": "bytes"
    } });
  });
}

function audioResponse(request) {
  var url = request.url;
  var rangeHeader = request.headers.get("Range");
  return caches.open(AUDIO_CACHE).then(function (cache) {
    return cache.match(url, { ignoreSearch: true }).then(function (hit) {
      if (hit) return serveFromBuffer(hit, rangeHeader, url);
      return fetch(url).then(function (response) {
        if (!response || !response.ok) return response;
        var copy = response.clone();
        cache.put(url, copy).catch(function () {});
        return serveFromBuffer(response, rangeHeader, url);
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (error) { return; }
  if (url.origin !== self.location.origin) return;

  if (url.pathname.indexOf("/audio-obelisk/") === 0) {
    if (/\.json$/.test(url.pathname)) {
      event.respondWith(networkFirst(request, SHELL_CACHE));
      return;
    }
    event.respondWith(audioResponse(request).catch(function () {
      return new Response(null, { status: 503 });
    }));
    return;
  }

  var isAsset = /\.(webp|png|jpg|jpeg|svg|gif|ico|webmanifest)$/.test(url.pathname);
  event.respondWith(isAsset ? staleWhileRevalidate(request, SHELL_CACHE)
                            : networkFirst(request, SHELL_CACHE));
});
