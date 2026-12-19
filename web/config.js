// Runtime config. The dev default below is overwritten at deploy time (M12), which writes
// auth: { mode: "cognito", domain: "<prefix>.auth.<region>.amazoncognito.com",
//         clientId: "<app client id>", redirectUri: "https://<domain_name>/" }
// The redirect URI must be one of the app client's callback_urls (infra/app/auth.tf).
export default { apiBase: "/api", auth: { mode: "dev", user: "dev:me" } };
