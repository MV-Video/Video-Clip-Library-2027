// Service worker: caches the app shell so the kiosk opens with no network.
// Videos are NOT cached here; they live in IndexedDB on the device.
// Bump VERSION whenever you change any file, so iPads pick up the update.
const VERSION = "kiosk-v12";
const SHELL = [
  "./", "./index.html", "./app.js", "./config.js", "./manifest.webmanifest",
  "./icons/apple-touch-icon.png", "./icons/icon-192.png", "./icons/icon-512.png",
  "./images/payload-7.svg", "./images/payload-8.svg", "./images/payload-9.svg",
  "./images/payload-10.svg", "./images/payload-11.svg", "./images/payload-12.svg",
  "./images/payload-1.svg", "./images/payload-2.svg", "./images/payload-3.svg",
  "./images/payload-4.svg", "./images/payload-5.svg", "./images/payload-6.svg"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then(async (keys) => {
      const old = keys.filter((k) => k !== VERSION);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Replacing an older version: reload any open kiosk window so it shows the new one right away.
      // Not awaited: the reload's own request has to wait until this worker has finished activating.
      if (old.length) {
        self.clients.matchAll({ type: "window" })
          .then((wins) => wins.forEach((w) => w.navigate(w.url).catch(() => {})));
      }
    })
  );
});

// Network first, cache as backup: when the iPad is online it always gets the newest files,
// so a change shows up the first time the kiosk is opened. Offline, on weak Wi-Fi (no answer in
// 3 seconds) or if the server has a problem, the copy saved on the iPad is used instead.
const NET_WAIT_MS = 3000;
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const saved = () => caches.match(req, { ignoreSearch: true })
      .then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : undefined));
    const net = fetch(req, { cache: "no-cache" }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    });
    const slow = new Promise((r) => setTimeout(() => r("slow"), NET_WAIT_MS));
    try {
      const res = await Promise.race([net, slow]);
      if (res !== "slow" && res.ok) return res;
      const hit = await saved();
      if (hit) return hit;
      return res === "slow" ? await net : res;
    } catch {
      return (await saved()) || Response.error();
    }
  })());
});
