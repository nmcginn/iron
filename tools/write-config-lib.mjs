// Turns `tofu output -json` (infra/app) into the text of web/config.js. Pure, so
// tests/js/write-config.test.js can drive it with a fixture; write-config.mjs is the shell.
//
// The shape it emits is the one io/auth.js and io/api.js read (see the comment in web/config.js).
// A deploy that wrote a config with a missing or malformed field would ship an app nobody can
// sign in to, so every field is checked and the failure says which one and what to do.

/** Outputs this file needs from infra/app/outputs.tf. */
export const REQUIRED_OUTPUTS = /** @type {const} */ (["cognito_domain", "user_pool_client_id"]);

/**
 * @param {unknown} outputs the parsed `tofu output -json`: `{ name: { value, type, sensitive } }`
 * @param {string} name
 * @returns {string}
 */
function outputString(outputs, name) {
  const entry =
    outputs && typeof outputs === "object"
      ? /** @type {Record<string, unknown>} */ (outputs)[name]
      : undefined;
  const value =
    entry && typeof entry === "object" ? /** @type {{value?: unknown}} */ (entry).value : undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `tofu output "${name}" is missing or empty. Has infra/app been applied in full? ` +
        "The first-pass apply does not create it.",
    );
  }
  return value.trim();
}

/** @param {string} host */
function isHostname(host) {
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host);
}

/**
 * @param {unknown} outputs parsed `tofu output -json`
 * @param {string} domainName the app's own domain (TF_VAR_domain_name), with no scheme or path
 * @returns {string} the whole text of web/config.js
 */
export function renderConfig(outputs, domainName) {
  const domain = outputString(outputs, "cognito_domain");
  const clientId = outputString(outputs, "user_pool_client_id");
  const app = (domainName ?? "").trim();

  if (!isHostname(app)) {
    throw new Error(
      `The app domain "${app}" is not a bare host name like tetsu.example.com. ` +
        "Check the DOMAIN_NAME repository variable.",
    );
  }
  if (!isHostname(domain) || !domain.endsWith(".amazoncognito.com")) {
    throw new Error(
      `tofu output "cognito_domain" is "${domain}", not a Cognito host name ` +
        "like tetsu-1a2b3c4d.auth.us-east-1.amazoncognito.com.",
    );
  }

  const config = {
    apiBase: "/api",
    auth: {
      mode: "cognito",
      domain,
      clientId,
      // Must be one of the app client's callback_urls (infra/app/auth.tf), trailing slash included.
      redirectUri: `https://${app}/`,
    },
  };
  return `// Written by tools/write-config.mjs at deploy time from \`tofu output\`. Not committed: the
// committed web/config.js is the dev default.
export default ${JSON.stringify(config, null, 2)};
`;
}
