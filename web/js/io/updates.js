// Registers the service worker (sw.js) and notices when a new release has been downloaded and is
// waiting. What a release is and how it is cached is sw.js's business; when to mention it is
// core/updates.js's.

import { APP_VERSION } from "../core/version.js";

/** A home-screen app can stay open for days without a page load, which is when browsers look. */
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * @param {{
 *   version?: string,
 *   container?: ServiceWorkerContainer | undefined,
 *   now?: () => number,
 *   reload?: () => void,
 * }} [deps] the browser's by default; replaced by stubs in unit tests
 */
export function createUpdates({
  version = APP_VERSION,
  container = globalThis.navigator?.serviceWorker, // undefined where unsupported or not https
  now = () => Date.now(),
  reload = () => location.reload(),
} = {}) {
  let registration = /** @type {ServiceWorkerRegistration | null} */ (null);
  let ready = false;
  let checkedAt = 0;

  return {
    /**
     * Never throws: without a service worker the app still works, it just needs a network to open.
     * @param {() => void} onReady called when a new release is waiting
     */
    async start(onReady) {
      if (!container) return;
      try {
        if (version === "dev") {
          // `make run` must always show the file just edited, so no service worker, not even one
          // left on localhost by trying out a stamped copy.
          for (const reg of await container.getRegistrations()) await reg.unregister();
          return;
        }
        const reg = await container.register("sw.js");
        registration = reg;
        checkedAt = now();
        const look = () => {
          // With no active worker this is the first install, not an update.
          if (!reg.waiting || !reg.active) return;
          ready = true;
          onReady();
        };
        const follow = () => {
          const installing = reg.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed") look();
          });
        };
        reg.addEventListener("updatefound", follow);
        follow(); // the page load itself may have started one already
        look();
      } catch (err) {
        console.warn(
          "Tetsu: couldn't set up offline use; the app needs a connection to open.",
          err,
        );
      }
    },

    /** @returns {boolean} is a new release downloaded and waiting? */
    isReady: () => ready,

    /** Look for a new release, at most once an hour. Call when the app comes back into view. */
    async check() {
      if (!registration || now() - checkedAt < CHECK_EVERY_MS) return;
      checkedAt = now();
      try {
        await registration.update();
      } catch {
        // Offline, most likely. The next page load looks again.
      }
    },

    /** Switch to the waiting release and reload into it. */
    apply() {
      const waiting = registration?.waiting;
      // Another tab may have switched already, and then a reload is all this one needs.
      if (!waiting) return reload();
      waiting.addEventListener("statechange", () => {
        if (waiting.state === "activated" || waiting.state === "redundant") reload();
      });
      waiting.postMessage("skip-waiting");
    },
  };
}
