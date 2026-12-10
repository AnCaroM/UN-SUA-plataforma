import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import { accessConfig, authorize, AccessError } from "../lib/access.mjs";

const env = { UNSUA_AUTH_MODE: "cloudflare", UNSUA_ACCESS_ISSUER: "https://unsua-test.cloudflareaccess.com", UNSUA_ACCESS_AUD: "test-audience", UNSUA_PUBLIC_ORIGIN: "https://panel.un-sua.online", UNSUA_ALLOWED_EMAILS: "owner@example.com" };
const config = accessConfig(env);
const { publicKey, privateKey } = await generateKeyPair("RS256");
const request = (headers = {}, method = "GET") => ({ method, headers: new Headers({ host: "panel.un-sua.online", ...headers }) });
async function token({ email = "owner@example.com", issuer = config.issuer, audience = config.audience, exp = Math.floor(Date.now()/1000)+60, key = privateKey } = {}) {
  return new SignJWT({ email }).setProtectedHeader({ alg: "RS256" }).setIssuer(issuer).setAudience(audience).setSubject("test-user").setIssuedAt().setExpirationTime(exp).sign(key);
}
async function denied(action, status) { await assert.rejects(action, e => e instanceof AccessError && e.status === status); }

test("remote config fails closed if incomplete or invalid", () => {
  for (const field of ["UNSUA_ACCESS_ISSUER", "UNSUA_ACCESS_AUD", "UNSUA_PUBLIC_ORIGIN", "UNSUA_ALLOWED_EMAILS"]) {
    assert.throws(() => accessConfig({ ...env, [field]: "" }), e => e.status === 503);
  }
  for (const issuer of ["https://evil.example", "http://team.cloudflareaccess.com", "https://team.cloudflareaccess.com.evil.example"]) {
    assert.throws(() => accessConfig({ ...env, UNSUA_ACCESS_ISSUER: issuer }));
  }
  assert.throws(() => accessConfig({ UNSUA_AUTH_MODE: "disabled" }));
});
test("requires a signed session, ignores spoofed email and forwarded host", async () => {
  await denied(() => authorize(request({ "cf-access-authenticated-user-email": "owner@example.com" }), config, publicKey), 401);
  await denied(() => authorize(request({ "cf-access-jwt-assertion": "fake" }), config, publicKey), 401);
  await denied(() => authorize(request({ host: "evil.example", "x-forwarded-host": "panel.un-sua.online", "cf-access-jwt-assertion": "fake" }), config, publicKey), 403);
});
test("valid owner session grants access", async () => {
  assert.deepEqual(await authorize(request({ "cf-access-jwt-assertion": await token() }), config, publicKey), { mode: "cloudflare", email: "owner@example.com" });
});
test("rejects expired, wrong audience, wrong issuer and wrong signature", async () => {
  const other = await generateKeyPair("RS256");
  for (const options of [{ exp: Math.floor(Date.now()/1000)-60 }, { audience: "other-app" }, { issuer: "https://other.cloudflareaccess.com" }, { key: other.privateKey }]) {
    const jwt = await token(options);
    await denied(() => authorize(request({ "cf-access-jwt-assertion": jwt }), config, publicKey), 401);
  }
});
test("requires expiration and identity claims", async () => {
  const jwt = await new SignJWT({ email: "owner@example.com" }).setProtectedHeader({ alg: "RS256" }).setIssuer(config.issuer).setAudience(config.audience).sign(privateKey);
  await denied(() => authorize(request({ "cf-access-jwt-assertion": jwt }), config, publicKey), 401);
});
test("unauthorized email denied even with valid signature", async () => {
  const jwt = await token({ email: "other@example.com" });
  await denied(() => authorize(request({ "cf-access-jwt-assertion": jwt, "cf-access-authenticated-user-email": "owner@example.com" }), config, publicKey), 403);
});
test("remote mutation requires exact same origin", async () => {
  const headers = { "cf-access-jwt-assertion": await token() };
  for (const origin of [undefined, "null", "https://evil.example", "https://panel.un-sua.online.evil.example"]) {
    await denied(() => authorize(request(origin ? { ...headers, origin } : headers, "POST"), config, publicKey), 403);
  }
  assert.equal((await authorize(request({ ...headers, origin: config.origin }, "POST"), config, publicKey)).mode, "cloudflare");
  await denied(() => authorize(request({ ...headers, origin: config.origin, "sec-fetch-site": "cross-site" }, "POST"), config, publicKey), 403);
});
test("local mode supports existing SSH tunnel but rejects remote hosts and Cloudflare", async () => {
  const local = accessConfig({});
  for (const host of ["localhost:3100", "127.0.0.1:3100", "localhost:3101", "127.0.0.1:3101"]) assert.equal((await authorize(request({ host }), local)).mode, "local");
  for (const host of ["panel.un-sua.online", "192.168.1.20:3100", "localhost.evil.example:3100"]) await denied(() => authorize(request({ host }), local), 403);
  for (const header of ["cf-ray", "cf-access-jwt-assertion", "cf-connecting-ip"]) await denied(() => authorize(request({ host: "127.0.0.1:3100", [header]: "spoofed" }), local), 403);
});
test("local mutations reject absent or foreign origin", async () => {
  const local = accessConfig({});
  for (const origin of [undefined, "https://evil.example"]) await denied(() => authorize(request({ host: "localhost:3100", ...(origin ? { origin } : {}) }, "POST"), local), 403);
  assert.equal((await authorize(request({ host: "127.0.0.1:3100", origin: "http://localhost:3101" }, "POST"), local)).mode, "local");
});
test("only exact brand images are public, and only for reading", async () => {
  const { isPublicBrandAsset } = await import("../lib/access.mjs");
  for (const path of ["/marca/unsua-horizontal-color.svg", "/marca/unsua-isotipo-color-512.png", "/marca/unsua-hero-background.webp"]) assert.ok(isPublicBrandAsset("GET", path), path);
  for (const path of ["/marca/", "/marca/../api/saj", "/marca/x.svg/../../api", "/marca/a.json", "/marca/sub/a.png", "/api/saj", "/marca/A.png", "/assets/logos/unsua-horizontal-color.svg"]) assert.equal(isPublicBrandAsset("GET", path), false, path);
  assert.equal(isPublicBrandAsset("POST", "/marca/unsua-horizontal-color.svg"), false);
});
test("denied navigations get a UN-SUA page with the right next step", async () => {
  const { authPageHtml, describeDenial } = await import("../lib/auth-page.mjs");
  assert.match(describeDenial({ status: 401, message: "", mode: "cloudflare", path: "/inversor" }).actions[0].href, /^\/inversor$/);
  assert.equal(describeDenial({ status: 403, message: "Tu cuenta no tiene acceso a esta plataforma.", mode: "cloudflare", path: "/" }).actions[0].href, "/cdn-cgi/access/logout");
  assert.equal(describeDenial({ status: 403, message: "Acceso remoto deshabilitado.", mode: "local", path: "/" }).actions.length, 0);
  const html = authPageHtml({ status: 403, message: "<script>x</script>", mode: "cloudflare", path: '/"><script>' });
  assert.doesNotMatch(html, /<script/);
});

test("only the landing page and its static files are public", async () => {
  const { publicKind } = await import("../lib/access.mjs");
  assert.equal(publicKind("GET", "/inicio"), "pagina");
  assert.equal(publicKind("HEAD", "/inicio"), "pagina");
  for (const path of ["/_next/static/chunks/app/inicio/page-1a2b.js", "/_next/static/media/InterVariable.p.woff2", "/assets/fotos/fachada-casablanca-tunja.webp", "/assets/logos/unsua-horizontal-color.svg", "/favicon.ico", "/icon.svg"]) assert.equal(publicKind("GET", path), "estatico", path);
  for (const path of ["/", "/inicio/", "/inicio/x", "/inversor", "/api/saj", "/api/branding", "/api/branding/logo/claro", "/medidor", "/api/medidor", "/facturas", "/api/facturas", "/api/facturas/archivo", "/personalizacion", "/_next/data/x.json", "/_next/static/../../api/saj", "/_next/static//x", "/assets/fotos/x.json", "/assets/fotos/sub/x.webp", "/assets/iconos/favicon.svg"]) assert.equal(publicKind("GET", path), null, path);
  assert.equal(publicKind("POST", "/inicio"), null);
  assert.equal(publicKind("GET", "/inicio?x=1".split("?")[0]), "pagina");
});
