// Stands in for the deployed site: serves a stamped copy of web/, sends /api and /s on to tetsu-local,
// and can publish a new release while a page is open. `make run` never registers the service
// worker (its version is "dev"), so the offline tests need a real release.

import { readFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { extname, join, normalize } from "node:path";
import { stampVersion, VERSIONED_FILES } from "../../tools/write-version-lib.mjs";

const TYPES = /** @type {Record<string, string>} */ ({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
});

/**
 * @typedef {{
 *   version: string,
 *   files?: Record<string, string>,
 *   missing?: string[],
 * }} Release `files` replaces the text of files in web/; `missing` ones answer 404, like an
 *   upload that stopped half-way
 */

/**
 * @param {{api: string, config: string, release: Release}} opts `api` is tetsu-local's origin;
 *   `config` is the text of config.js
 */
export async function startReleaseServer({ api, config, release }) {
  let current = release;
  let stalled = false;

  /** @param {string} file @returns {Promise<string | Buffer>} */
  async function read(file) {
    if (current.missing?.includes(file)) throw new Error("not uploaded");
    if (file === "config.js") return config;
    const replaced = current.files?.[file];
    if (replaced !== undefined) return replaced;
    const bytes = await readFile(join("web", file));
    return VERSIONED_FILES.includes(file) ? stampVersion(bytes.toString(), current.version) : bytes;
  }

  const server = createServer(async (req, res) => {
    if (stalled) return; // accepted, never answered: one bar of signal
    const { pathname } = new URL(req.url ?? "/", "http://site");
    if (pathname.startsWith("/api/") || pathname.startsWith("/s/")) {
      const upstream = httpRequest(
        new URL(req.url ?? "/", api),
        { method: req.method, headers: req.headers },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => res.writeHead(502).end());
      req.pipe(upstream);
      return;
    }
    const file = pathname === "/" ? "index.html" : normalize(pathname).slice(1);
    try {
      const body = await read(file);
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        "cache-control": "no-cache",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(null)));
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());

  return {
    url: `http://127.0.0.1:${address.port}`,
    /** @param {Release} next */
    publish(next) {
      current = next;
    },
    /** @param {boolean} on stop answering, without refusing connections */
    stall(on) {
      stalled = on;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
