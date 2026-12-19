/* Sayaç Okuyucu — Çevrimdışı PWA Service Worker (GitHub Pages Uyumlu) */
const CACHE_NAME = "sayac-okuyucu-v1.2.0";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./favicon.svg"
];
const OPTIONAL_ICONS = [
  "./favicon-32.png",
  "./apple-touch-icon.png",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-512-maskable.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL);
        // PNG ikonlar henüz yüklenmemişse kurulumu bozmamak için opsiyonel olarak önbelleğe al
        await Promise.allSettled(
          OPTIONAL_ICONS.map(async (assetUrl) => {
            try {
              const res = await fetch(assetUrl, { cache: "no-cache" });
              if (res && res.ok) await cache.put(assetUrl, res);
            } catch (_) {}
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;

  // Sadece aynı domain (GitHub Pages) GET isteklerini önbellekle.
  // Gemini API (POST) veya harici sunucu istekleri asla önbelleğe alınmaz.
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Navigasyon (sayfa açılışı) istekleri: Önce önbellekten anında aç, arka planda güncelle (Stale-While-Revalidate)
  // İnternetsizken veya zayıf sinyalde uygulama beklemeden açılır.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const networkPromise = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        // Arka planda güncelleme çalışır; kullanıcı beklemez
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;

      // Bilinmeyen alt yol isteğinde ana uygulamayı döndür
      if (req.mode === "navigate") {
        const fallback = await cache.match("./index.html");
        if (fallback) return fallback;
      }

      return new Response("Çevrimdışı: Uygulama önbellekte bulunamadı.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    })
  );
});