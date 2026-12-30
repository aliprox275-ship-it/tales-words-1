/* ex110: Service Worker v73 — Training reorder; pack Range forwarded on miss for resumable downloads; tw-packs-v1 preserved.
   ex108: Service Worker v71 — per-level audio packs (tw-packs-v1 preserved
   on activate; /audio-packs/*.opus served from it with Range slicing,
   pack JSON network-first into it; a pack miss is never auto-cached).
   ex107: Service Worker v70 — data split, shell-only precache; tw-audio-v19 untouched.
   ex82: Service Worker v45 — audit batch 1 fixes (ali
   2026-12-23). Same content as ex77 v40, VERSION v45 only; audio cache tw-audio-v19 and manifest cache
   tw-manifest-v1 untouched.
   ex69: Service Worker v32 — offline/audio fixes (ali 2026-12-18).
   Manifests live in the stable tw-manifest-v1 cache: activate
   preserves it (and migrates manifests out of old shell caches
   before deleting them), so a VERSION bump can no longer delete
   the downloaded manifests and kill recorded audio offline.
   ex68: Service Worker v31 — data-safety fixes (ali 2026-12-18).
   Same content as ex67 v30, VERSION v31 only. /api/gemini is POST-only:
   POST bypasses this SW (method check below) and a GET there returns 405,
   which networkFirst never caches (res.ok only) — no cache poisoning.
   Audio cache stays tw-audio-v19 on purpose (see below): bumping it
   would delete ~250 MB of downloaded Obelisk audio.
   تطبيق القراءة — Service Worker v22 (Obelisk redesign)
   - التثبيت: يخزّن هيكل التطبيق فقط (الصفحة + manifest + الأيقونات).
   - الصوت المسجل (Obelisk): حزم Opus تحت audio-obelisk/ — أسماؤها تحمل
     بصمة محتوى (hash) فلا يمكن أن تُقدَّم نسخة قديمة أبدًا. تُخزَّن كاملة
     في كاش صوت مُصدَر (tw-audio-v19) وتُقدَّم طلبات Range منها:
     * عند التشغيل أونلاين: أول مرة تُنزَّل الحزمة كاملة وتُحفظ، وبعدها
       كل المقاطع منها تُقدَّم من الكاش.
     * زر «تحميل الصوت للاستخدام بدون نت» بالصفحة ينزّل كل الحزم
       (114 ملف، ~250 ميغا) مرة واحدة على واي فاي.
     * أوفلاين: أي حزمة محفوظة تشتغل؛ واللي ما انحفظت يرجع صوت الجهاز.
     (السبب: Cache API ما يقبل تخزين ردود 206 الجزئية، فلازم نخزّن الملف
     الكامل ونقطّع منه.)
   - الـ manifest (audio-obelisk/manifest-<lang>.json): network-first،
     لأنه يتحدث عند كل إعادة تسجيل.
   - التشغيل: network-first للصفحة والتنقلات؛ والأصول الثابتة
     (الصور والأيقونات والـmanifest) بـ stale-while-revalidate.
   - التحديث: كاش مُصدَر؛ النسخة الجديدة تحذف كل الكاشات القديمة
     بأسمائها السابقة — بما فيها كاش الصوت القديم (reading-audio-v1،
     572 ميغا من الحزم القديمة) لأن النظام الجديد لا يستخدمه أبدًا —
     وتُفعّل نفسها (skipWaiting + clients.claim). */

var VERSION = "v73";
var SHELL_CACHE = "reading-shell-" + VERSION;
/* Audio cache stays v19 on purpose: bumping it would delete ~250 MB of
   downloaded Obelisk audio and force a full re-download. */
var AUDIO_CACHE = "tw-audio-v19";
/* ex69: stable manifest cache — never versioned, never deleted on
   activate. The page's «تحميل كل شيء» writes the manifests here and
   the fetch handler below refreshes them here (network-first), so
   offline recorded audio survives every shell VERSION bump. */
var MANIFEST_CACHE = "tw-manifest-v1";
/* ex108: downloaded per-level packs — never deleted on activate,
   deleting a level is the page\u2019s explicit per-file delete. */
var PACK_CACHE = "tw-packs-v1";

/* ex88: precache ONLY the shell (~1.3MB). Data files (~10MB total)
   are cached by the fetch handler as they are used, rescued from the
   old shell cache on activate, and fully downloadable via the page's
   «تحميل كل شيء» button. First visit no longer downloads everything. */
var SHELL_FILES = [
  "./",
  "./index.html",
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
      /* index.html (and "./", which serves the same page) are fetched
         bypassing the browser HTTP cache, so the new shell can never
         re-cache a stale copy of the page. */
      var fresh = SHELL_FILES.map(function (u) {
        return (u === "./" || u === "./index.html")
          ? new Request(u, { cache: "reload" })
          : u;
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
      /* ex69: rescue the audio manifests from any old cache (the
         page used to save them into reading-shell-v20) into the
         stable manifest cache BEFORE deleting old caches, so an
         update never strands downloaded audio without its index. */
      var manifestUrls = ["/audio-obelisk/manifest-en.json", "/audio-obelisk/manifest-de.json"];
      var rescue = caches.open(MANIFEST_CACHE).then(function (mc) {
        return Promise.all(manifestUrls.map(function (u) {
          return mc.match(u, { ignoreSearch: true }).then(function (hit) {
            if (hit) return null;
            return caches.match(u, { ignoreSearch: true }).then(function (old) {
              if (old) return mc.put(u, old.clone ? old.clone() : old);
              return null;
            });
          }).catch(function () { return null; });
        }));
      }).catch(function () { return null; });
      var dataUrls = ["/data/stories.js", "/data/bank.js", "/data/conv.js",
        "/data/exams.js", "/data/grammar.js", "/data/extra.js",
        "/data/books.js", "/data/dict.js", "/data/exams-extra.js"];
      var rescueData = caches.open(SHELL_CACHE).then(function (sc) {
        return Promise.all(dataUrls.map(function (u) {
          return sc.match(u, { ignoreSearch: true }).then(function (hit) {
            if (hit) return null;
            return caches.match(u, { ignoreSearch: true }).then(function (old) {
              if (old) return sc.put(u, old.clone ? old.clone() : old);
              return null;
            });
          }).catch(function () { return null; });
        }));
      }).catch(function () { return null; });
      return rescue.then(function () { return rescueData; }).then(function () {
        return Promise.all(keys.map(function (key) {
          // v22: نحذف كل كاش قديم ما عدا كاش الهيكل الحالي وكاش الصوت الجديد.
          // كاش الصوت القديم (reading-audio-v1) يُحذف عمدًا: النظام الجديد
          // لا يطلب الحزم القديمة أبدًا، فيتحرر ~572 ميغا من الهاتف.
          // ex69: وكاش القوائم الثابت tw-manifest-v1 لا يُحذف أبدًا.
          if (key !== SHELL_CACHE && key !== AUDIO_CACHE && key !== MANIFEST_CACHE && key !== PACK_CACHE) {
            return caches.delete(key);
          }
        }));
      });
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* Network-first: نسخة حديثة عند الاتصال تُخزَّن في كاش الهيكل،
   ونسخة الكاش عند الانقطاع. */
function networkFirst(request, cacheName) {
  return fetch(request).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(cacheName).then(function (cache) { cache.put(request, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      if (request.mode === "navigate") return caches.match("./index.html");
      return hit;
    });
  });
}

/* Stale-while-revalidate للأصول الثابتة (صور/أيقونات/manifest):
   تُقدَّم نسخة الكاش فورًا وتُحدَّث من الشبكة في الخلفية. */
function staleWhileRevalidate(request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(request).then(function (res) {
        if (res && res.ok) cache.put(request, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    });
  });
}

/* ---- الصوت أوفلاين (v19) ----
   المشغّل يطلب مقطعًا صغيرًا من حزمة كبيرة عبر Range، والـ Cache API
   يرفض تخزين رد 206 جزئي. الحل: نخزّن الملف الكامل، ونقطّع منه Range. */
function parseRange(header, total) {
  var m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m) return null;
  var start, end;
  if (m[1] === "" && m[2] !== "") {
    var n = parseInt(m[2], 10);
    if (isNaN(n) || n <= 0) return null;
    start = Math.max(0, total - n);
    end = total - 1;
  } else {
    start = m[1] === "" ? 0 : parseInt(m[1], 10);
    end = m[2] === "" ? total - 1 : parseInt(m[2], 10);
    if (isNaN(start) || isNaN(end)) return null;
    if (start > end || start >= total) return null;
    if (end >= total) end = total - 1;
  }
  return { start: start, end: end };
}

function audioContentType(url) {
  if (url.indexOf(".opus") !== -1) return "audio/ogg";
  return "audio/mpeg";
}

function serveFromBuffer(res, rangeHeader, url) {
  return res.arrayBuffer().then(function (buf) {
    var total = buf.byteLength;
    var ct = audioContentType(url || "");
    if (!rangeHeader) {
      return new Response(buf, { status: 200, headers: {
        "Content-Type": ct,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes"
      } });
    }
    var r = parseRange(rangeHeader, total);
    if (!r) {
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
    }
    var slice = buf.slice(r.start, r.end + 1);
    return new Response(slice, { status: 206, headers: {
      "Content-Type": ct,
      "Content-Length": String(r.end - r.start + 1),
      "Content-Range": "bytes " + r.start + "-" + r.end + "/" + total,
      "Accept-Ranges": "bytes"
    } });
  });
}

/* ex108: pack file — serve the downloaded copy (Range-sliced) from
   tw-packs-v1; on a miss fetch from network WITHOUT caching, so playing
   a word never silently downloads a level the user did not choose.
   Offline miss -> 503 -> page falls back to bundle/TTS. */
function packResponse(request) {
  var url = request.url;
  var rangeHeader = request.headers.get("Range");
  return caches.open(PACK_CACHE).then(function (cache) {
    return cache.match(url, { ignoreSearch: true }).then(function (hit) {
      if (hit) return serveFromBuffer(hit, rangeHeader, url);
      return fetch(request).then(function (res) {
        if (!res || !res.ok) return res;
        if (res.status === 206) return res; /* ex110 true Range resume */
        if (!rangeHeader) return res; /* ex110 stream downloads: progress/cancel */
        return serveFromBuffer(res, rangeHeader, url);
      });
    });
  });
}

function audioResponse(request) {
  var url = request.url;
  var rangeHeader = request.headers.get("Range");
  return caches.open(AUDIO_CACHE).then(function (cache) {
    return cache.match(url, { ignoreSearch: true }).then(function (hit) {
      if (hit) return serveFromBuffer(hit, rangeHeader, url);
      return fetch(url).then(function (res) {
        if (!res || !res.ok) return res;
        var copy = res.clone();
        cache.put(url, copy).catch(function () {});
        return serveFromBuffer(res, rangeHeader, url);
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // خطوط Google وغيرها تمر كما هي

  /* v20: حزم Obelisk (audio-obelisk/*.opus) تُخدَّم من كاش الصوت
     (ملف كامل + تقطيع Range). أسماؤها تحمل بصمة محتوى فالكاش آمن.
     ملفات الـ manifest (JSON) تُخدَّم network-first لأنها تتحدث. */
  if (url.pathname.indexOf("/audio-obelisk/") === 0) {
    if (/\.json$/.test(url.pathname)) {
      /* ex69: manifests refresh into the stable cache, not the
         versioned shell cache that the next bump deletes. */
      event.respondWith(networkFirst(request, MANIFEST_CACHE));
      return;
    }
    event.respondWith(audioResponse(request).catch(function () {
      return new Response(null, { status: 503 });
    }));
    return;
  }

  /* ex108: audio packs. JSON (packs-index/manifest-packs) network-first
     into the packs cache so the level list + manifest work offline;
     .opus from the packs cache with Range slicing. */
  if (url.pathname.indexOf("/audio-packs/") === 0 ||
      /^\/(packs-index|manifest-packs-(en|de))\.json$/.test(url.pathname)) {
    if (/\.json$/.test(url.pathname)) {
      event.respondWith(networkFirst(request, PACK_CACHE));
      return;
    }
    event.respondWith(packResponse(request).catch(function () {
      return new Response(null, { status: 503 });
    }));
    return;
  }

  var isAsset = /\.(webp|png|jpg|jpeg|svg|gif|ico|webmanifest)$/.test(url.pathname);
  event.respondWith(isAsset ? staleWhileRevalidate(request, SHELL_CACHE)
                            : networkFirst(request, SHELL_CACHE));
});
