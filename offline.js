// Registered only when the user requests an offline copy. Updates install atomically.
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(VERSION)
      .then((c) =>
        c.addAll(
          ASSETS.map(
            (f) =>
              new Request(new URL(f, self.registration.scope), {
                cache: "reload",
              }),
          ),
        ),
      ),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("mantis-") && name !== VERSION)
          await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    !url.href.startsWith(self.registration.scope)
  )
    return;
  const name = url.pathname.split("/").pop() || "index.html";
  if (!ASSETS.includes(name)) return;
  event.respondWith(
    caches
      .open(VERSION)
      .then(
        async (c) =>
          (await c.match(new URL(name, self.registration.scope))) ||
          fetch(event.request),
      ),
  );
});
