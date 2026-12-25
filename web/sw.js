// The service worker: Tetsu opens and logs a workout with no network. `/api/*` is never touched.
//
// Each deploy is one release, saved whole in its own cache, and a page only ever runs files from
// one release. Refreshing files one at a time would be simpler, but a signal lost half-way would
// leave new modules importing from old ones, and the app would not start in the garage.
//
// This file is the release marker: the deploy stamps VERSION and uploads it last, once every
// other file is in place. So it imports nothing. A browser re-checks imports too, and one that
// arrived early would install a half-uploaded release.

const VERSION = "dev"; // stamped by tools/write-version.mjs, with js/core/version.js
const CACHE_PREFIX = "tetsu-";
const CACHE = CACHE_PREFIX + VERSION;

/** How long index.html and config.js may keep a person waiting on a bad signal. */
const NETWORK_WAIT_MS = 3000;
/** After giving up once, don't wait again for the next file of the same page load. */
const GIVE_UP_FOR_MS = 10_000;

/** Every file in web/ except this one; tests/js/pwa.test.js fails if one is missing. */
const PRECACHE = [
  "./", // index.html
  "config.js",
  "css/app.css",
  "data/exercises.json",
  "data/instructions.json",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512-maskable.png",
  "icons/icon-512.png",
  "icons/icon.svg",
  "js/core/backoff.js",
  "js/core/chart.js",
  "js/core/custom-exercises.js",
  "js/core/export.js",
  "js/core/format.js",
  "js/core/fun.js",
  "js/core/history-view.js",
  "js/core/muscles.js",
  "js/core/pending.js",
  "js/core/pkce.js",
  "js/core/prefs.js",
  "js/core/progress.js",
  "js/core/regions.js",
  "js/core/rest.js",
  "js/core/routes.js",
  "js/core/routines.js",
  "js/core/search.js",
  "js/core/share.js",
  "js/core/summary-view.js",
  "js/core/synced-list.js",
  "js/core/tokens.js",
  "js/core/updates.js",
  "js/core/uuid7.js",
  "js/core/version.js",
  "js/core/workout.js",
  "js/io/api.js",
  "js/io/auth.js",
  "js/io/catalog.js",
  "js/io/custom-exercises.js",
  "js/io/progress.js",
  "js/io/routines.js",
  "js/io/store.js",
  "js/io/sync.js",
  "js/io/synced-list.js",
  "js/io/updates.js",
  "js/main.js",
  "js/ui/body-data.js",
  "js/ui/bodymap.js",
  "js/ui/chart.js",
  "js/ui/confirm.js",
  "js/ui/dom.js",
  "js/ui/exercise-form.js",
  "js/ui/export-panel.js",
  "js/ui/history-detail.js",
  "js/ui/history-row.js",
  "js/ui/history.js",
  "js/ui/home.js",
  "js/ui/how-to.js",
  "js/ui/login.js",
  "js/ui/menu.js",
  "js/ui/pending.js",
  "js/ui/picker.js",
  "js/ui/progress-exercise.js",
  "js/ui/progress-page.js",
  "js/ui/progress.js",
  "js/ui/rest-bar.js",
  "js/ui/routine-form.js",
  "js/ui/settings.js",
  "js/ui/share-panel.js",
  "js/ui/share.js",
  "js/ui/slot.js",
  "js/ui/start-from.js",
  "js/ui/summary-body.js",
  "js/ui/summary.js",
  "js/ui/update-banner.js",
  "js/ui/workout.js",
  "manifest.webmanifest",
];

const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

/** @param {string} path @returns {string} */
const urlOf = (path) => new URL(path, sw.location.href).href;
const SHELL = urlOf("./");
const CONFIG = urlOf("config.js");
const FILES = new Set(PRECACHE.map(urlOf));

let gaveUpAt = Number.NEGATIVE_INFINITY;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // All or nothing: if one file fails, this release isn't installed and the old one carries
      // on. `no-cache` revalidates, so files that didn't change cost a 304.
      await cache.addAll([...FILES].map((url) => new Request(url, { cache: "no-cache" })));
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE);
      await Promise.all(old.map((k) => caches.delete(k)));
    })(),
  );
});

// Sent by io/updates.js when the person taps Reload. Until then a new release waits, so it can
// never swap files under a workout.
sw.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") event.waitUntil(sw.skipWaiting());
});

sw.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Without the query: a sign-in callback (`/?code=…`) is still the shell, and its code must
  // never become a cache key.
  const { origin, pathname } = new URL(event.request.url);
  const url = origin + pathname;
  if (url === SHELL || url === urlOf("index.html")) event.respondWith(networkFirst(event, SHELL));
  else if (url === CONFIG) event.respondWith(networkFirst(event, CONFIG));
  else if (FILES.has(url)) event.respondWith(cacheFirst(event.request, url));
  // Anything else, above all /api/*, goes to the network as if there were no service worker.
});

/** @param {string} url @returns {Promise<Response | undefined>} */
const saved = async (url) => (await caches.open(CACHE)).match(url, { ignoreVary: true });

/** @param {Request} request @param {string} url @returns {Promise<Response>} */
async function cacheFirst(request, url) {
  return (await saved(url)) ?? fetch(request);
}

/**
 * The network's answer if it comes in time and is a good one, else the saved copy.
 * @param {FetchEvent} event
 * @param {string} url
 * @returns {Promise<Response>}
 */
async function networkFirst(event, url) {
  const network = fetch(event.request).then(async (res) => {
    // config.js belongs to the site, not to a release, so the newest is worth keeping. The shell
    // is not kept: offline it must match the files saved with it.
    if (res.ok && url === CONFIG) await keep(url, res.clone());
    return res;
  });
  // A slow config.js still gets saved for next time after we stop waiting for it.
  event.waitUntil(network.catch(() => {}));

  const wait = Date.now() - gaveUpAt < GIVE_UP_FOR_MS ? 0 : NETWORK_WAIT_MS;
  const first = await Promise.race([
    network.catch(() => null),
    new Promise((resolve) => setTimeout(resolve, wait, "slow")),
  ]);
  if (first instanceof Response && first.ok) return first;
  if (first === "slow" && wait > 0) gaveUpAt = Date.now();
  // Nothing saved (the browser cleared it): the network's answer, however late or bad.
  return (await saved(url)) ?? network;
}

/** @param {string} url @param {Response} res */
async function keep(url, res) {
  try {
    await (await caches.open(CACHE)).put(url, res);
  } catch {
    // Storage is full: the copy saved at install still works.
  }
}
