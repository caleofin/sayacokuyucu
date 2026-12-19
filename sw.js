/* Sayaç Okuyucu — Service Worker (GitHub Pages & Cloudflare Pages uyumlu) */
const CACHE_NAME = "sayac-okuyucu-v1.4.0";

function scopeUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function fetchCleanResponse(url, fallbackContentType) {
  const res = await fetch(url, { cache: "reload" });
  if (!res || !res.ok) return null;
  // Redirected response'ları temizleyerek Chrome navigate güvenlik hatasını engelle
  if (res.redirected) {
    const buf = await res.arrayBuffer();
    const headers = new Headers(res.headers);
    if (fallbackContentType && !headers.has("Content-Type")) {
      headers.set("Content-Type", fallbackContentType);
    }
    return new Response(buf, {
      status: 200,
      statusText: "OK",
      headers
    });
  }
  return res;
}

async function precacheAll() {
  const cache = await caches.open(CACHE_NAME);
  const rootHref = scopeUrl("./");
  const indexHref = scopeUrl("index.html");

  // Ana HTML'i hem klasör kökü (./) hem index.html anahtarıyla önbelleğe yaz
  let htmlRes = await fetchCleanResponse(indexHref, "text/html; charset=utf-8").catch(() => null);
  if (!htmlRes) {
    htmlRes = await fetchCleanResponse(rootHref, "text/html; charset=utf-8").catch(() => null);
  }
  if (htmlRes) {
    await cache.put(rootHref, htmlRes.clone());
    await cache.put(indexHref, htmlRes.clone());
  }

  const extraAssets = [
    "manifest.json",
    "favicon.svg",
    "icon-192.png",
    "icon-512.png",
    "icon-512-maskable.png",
    "apple-touch-icon.png",
    "favicon-32.png"
  ];

  await Promise.allSettled(
    extraAssets.map(async (rel) => {
      const href = scopeUrl(rel);
      const res = await fetchCleanResponse(href);
      if (res) await cache.put(href, res);
    })
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheAll().then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
  if (event.data && event.data.type === "RECACHE_ALL") {
    event.waitUntil(precacheAll());
  }
});

async function fetchWithTimeout(request, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Harici API (Gemini, Proxy vb.) isteklerine karışma
  if (url.origin !== self.location.origin) return;

  // Sayfa yenileme / açılış (bodrumda internet yoksa veya 1 çubuk donuyorsa anında önbellekten aç)
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const rootHref = scopeUrl("./");
      const indexHref = scopeUrl("index.html");

      try {
        const netRes = await fetchWithTimeout(req, 2500);
        if (netRes && netRes.ok) {
          if (!netRes.redirected) {
            cache.put(rootHref, netRes.clone()).catch(() => {});
            cache.put(indexHref, netRes.clone()).catch(() => {});
          } else {
            const buf = await netRes.clone().arrayBuffer();
            const clean = new Response(buf, {
              status: 200,
              statusText: "OK",
              headers: { "Content-Type": "text/html; charset=utf-8" }
            });
            cache.put(rootHref, clean.clone()).catch(() => {});
            cache.put(indexHref, clean).catch(() => {});
          }
          return netRes;
        }
      } catch (_) {
        // Çevrimdışı veya bağlantı zaman aşımı -> önbellekten sun
      }

      const cached =
        (await cache.match(req, { ignoreSearch: true })) ||
        (await cache.match(rootHref)) ||
        (await cache.match(indexHref));

      if (cached) return cached;

      return new Response(
        "<!doctype html><html lang='tr'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><body style='font-family:sans-serif;padding:24px;text-align:center'><h2>Çevrimdışı Önbellek Bulunamadı</h2><p>İnternet varken sayfayı bir kez açıp yenileyin. Kaydedilen sayaç verileriniz cihaz hafızasında güvendedir.</p></body></html>",
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    })());
    return;
  }

  // Statik dosyalar (ikonlar, manifest, favicon) -> Önbellek öncelikli + arka planda güncelle
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) {
      fetch(req)
        .then((net) => {
          if (net && net.ok && !net.redirected) cache.put(req, net.clone());
        })
        .catch(() => {});
      return cached;
    }
    try {
      const net = await fetch(req);
      if (net && net.ok && !net.redirected) cache.put(req, net.clone());
      return net;
    } catch (_) {
      return new Response("", { status: 504 });
    }
  })());
});
