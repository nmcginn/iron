// Stamps a release's version into the two files that carry it. Pure, so tests can stamp a copy.

/** The files to stamp, relative to web/. sw.js names its cache after it (docs/DECISIONS.md D37). */
export const VERSIONED_FILES = ["js/core/version.js", "sw.js"];

/**
 * @param {string} source a file that declares its version as "dev"
 * @param {string} version the deploy passes the date and id of its commit, "2026-12-25-<sha>"
 * @returns {string}
 */
export function stampVersion(source, version) {
  if (!/^[a-z0-9.-]{1,80}$/i.test(version) || version === "dev") {
    throw new Error(`"${version}" is not a usable version. Pass the commit being deployed.`);
  }
  const declaration = /^((?:export )?const (?:APP_)?VERSION = )"dev";/gm;
  if ([...source.matchAll(declaration)].length !== 1) {
    throw new Error('Expected exactly one `VERSION = "dev"` to stamp. Was this already stamped?');
  }
  return source.replace(declaration, `$1"${version}";`);
}
