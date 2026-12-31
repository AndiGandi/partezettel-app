const CACHE_NAME = "partezettel-shell-v518";
const LIB_CACHE = "partezettel-libs-v1";   // Bibliotheken (three.js) bleiben über App-Versionen hinweg erhalten
const THREE_PREFIX = "https://cdn.jsdelivr.net/npm/three@0.160.0/";
// v462: Supabase und jsPDF für den Start ohne Internet – online immer frisch vom Netz, offline aus dem Zwischenspeicher
const START_LIBS = ["https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js", "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js"];
const SHELL_FILES = ["./index.html", "./style.css", "./grundlagen.js", "./erfassung.js", "./bestand.js", "./person.js", "./export.js", "./stammbaum.js", "./import.js", "./komfort.js", "./tree3d.js", "./chronik.js", "./haeuser.js", "./berufe.js", "./pruefung.js", "./partezettel_ki.js", "./hinweise.js", "./config.js", "./manifest.json"];

self.addEventListener("install", event => {
  event.waitUntil(Promise.all([
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES)),
    // Bibliotheken vorab holen; scheitert das (z. B. offline), bleibt die Installation trotzdem gültig
    caches.open(LIB_CACHE).then(cache => Promise.all(START_LIBS.map(url =>
      fetch(new Request(url, { mode: "no-cors" })).then(antwort => cache.put(url, antwort)).catch(() => {})
    )))
  ]));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("partezettel-shell-") && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);

  // 3D-Bibliothek: einmal laden, danach aus dem Zwischenspeicher (auch offline).
  if (event.request.url.startsWith(THREE_PREFIX)) {
    event.respondWith(
      caches.open(LIB_CACHE).then(async cache => {
        const treffer = await cache.match(event.request);
        if (treffer) return treffer;
        const antwort = await fetch(event.request);
        if (antwort.ok) cache.put(event.request, antwort.clone());
        return antwort;
      })
    );
    return;
  }

  // v462: Start-Bibliotheken – zuerst das Netz, ohne Netz der Zwischenspeicher
  if (START_LIBS.includes(event.request.url)) {
    event.respondWith(
      fetch(event.request)
        .then(antwort => {
          const kopie = antwort.clone();
          caches.open(LIB_CACHE).then(cache => cache.put(event.request.url, kopie));
          return antwort;
        })
        .catch(() => caches.open(LIB_CACHE).then(cache => cache.match(event.request.url)).then(t => t || Response.error()))
    );
    return;
  }

  // Eigene Dateien: zuerst das Netz (immer aktuell), ohne Netz der Zwischenspeicher.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then(antwort => {
          const kopie = antwort.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, kopie));
          return antwort;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
  }
});

// v493: Mitteilungen („Neue Geschichte der Woche“) – kommen über die Edge Function geschichte-mitteilung
self.addEventListener("push", event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Familienspuren", body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(d.title || "Familienspuren", {
    body: d.body || "", tag: d.tag || "familienspuren", renotify: true,
    icon: "./icon-192.png", badge: "./icon-192.png", data: { url: d.url || "./?ziel=chronik" }
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const ziel = new URL(event.notification.data?.url || "./?ziel=chronik", self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(fenster => {
    const offen = fenster.find(f => f.url.startsWith(self.registration.scope));
    const was = /ziel=tagesblatt/.test(ziel) ? "tagesblatt" : /ziel=aufgabe/.test(ziel) ? "aufgabe" : "chronik";   // v503/v506
    if (offen) { offen.postMessage({ typ: "fs-ziel", ziel: was }); return offen.focus(); }
    return self.clients.openWindow(ziel);
  }));
});
