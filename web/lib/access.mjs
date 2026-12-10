import { createRemoteJWKSet, jwtVerify } from "jose";

export class AccessError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** @param {Record<string, string | undefined>} env */
export function accessConfig(env = process.env) {
  const mode = env.UNSUA_AUTH_MODE ?? "local";
  if (mode === "local") return { mode };
  if (mode !== "cloudflare") throw new AccessError(503, "Modo de acceso inválido.");
  const issuer = env.UNSUA_ACCESS_ISSUER ?? "";
  const audience = env.UNSUA_ACCESS_AUD ?? "";
  const origin = env.UNSUA_PUBLIC_ORIGIN ?? "";
  const emails = (env.UNSUA_ALLOWED_EMAILS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience.trim() ||
      !/^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(origin) || !emails.length ||
      emails.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new AccessError(503, "El acceso remoto aún no está configurado.");
  }
  return { mode, issuer, audience, origin, emails };
}

// Imágenes de marca sin datos, públicas para que la página de inicio de sesión
// de Cloudflare (otro dominio) pueda cargarlas. Solo lectura y nombres exactos.
const PUBLIC_BRAND_ASSET = /^\/marca\/[a-z0-9-]+\.(png|svg|webp)$/;
/** @param {string} method @param {string} pathname */
export function isPublicBrandAsset(method, pathname) {
  return (method === "GET" || method === "HEAD") && PUBLIC_BRAND_ASSET.test(pathname);
}

// Página de inicio pública y lo que necesita para pintarse: la página, el
// código y estilos compilados de Next (sin datos), sus fotos, logotipos e
// iconos. Todo lo demás (panel y APIs) sigue exigiendo sesión.
const PUBLIC_PAGES = new Set(["/inicio"]);
const PUBLIC_STATIC = [
  /^\/_next\/static\/[A-Za-z0-9._~\-\/]+$/,
  /^\/assets\/(fotos|logos)\/[a-z0-9-]+\.(webp|svg|png)$/,
  /^\/(favicon\.ico|icon\.svg|apple-icon\.png|manifest\.webmanifest)$/,
];
/**
 * @param {string} method @param {string} pathname
 * @returns {"pagina" | "estatico" | null}
 */
export function publicKind(method, pathname) {
  if (method !== "GET" && method !== "HEAD") return null;
  if (pathname.includes("..") || pathname.includes("//")) return null;
  if (PUBLIC_PAGES.has(pathname)) return "pagina";
  if (PUBLIC_STATIC.some(re => re.test(pathname))) return "estatico";
  return null;
}

const keySets = new Map();
/** @param {string} issuer */
function keysFor(issuer) {
  if (!keySets.has(issuer)) keySets.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), { timeoutDuration: 5000 }));
  return keySets.get(issuer);
}

const localHosts = new Set(["127.0.0.1:3100", "localhost:3100", "127.0.0.1:3101", "localhost:3101"]);
/** Validates every request without trusting forwarded identity headers.
 * @param {{headers: Headers, method: string}} request
 * @param {ReturnType<typeof accessConfig>} config
 * @param {Parameters<typeof jwtVerify>[1]} [keys]
 */
export async function authorize(request, config, keys) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  if (config.mode === "local") {
    // A tunnel must preserve its public Host; reject Cloudflare traffic in local mode.
    if (!localHosts.has(host) || ["cf-ray", "cf-connecting-ip", "cf-access-jwt-assertion"].some(h => request.headers.has(h))) {
      throw new AccessError(403, "Acceso remoto deshabilitado.");
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) &&
        (!origin || !localHosts.has(new URL(origin).host) || !origin.startsWith("http://"))) {
      throw new AccessError(403, "Origen no permitido.");
    }
    return { mode: "local", email: null };
  }
  if (!config.origin || host !== new URL(config.origin).host) throw new AccessError(403, "Dominio no permitido.");
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || token.length > 16384) throw new AccessError(401, "Inicia sesión para acceder a UN-SUA.");
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys ?? keysFor(config.issuer), {
      issuer: config.issuer, audience: config.audience, algorithms: ["RS256"],
      requiredClaims: ["sub", "iat", "exp", "email"], clockTolerance: 5,
    }));
  } catch { throw new AccessError(401, "La sesión no es válida o ha vencido. Vuelve a iniciar sesión."); }
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  if (!config.emails?.includes(email)) throw new AccessError(403, "Tu cuenta no tiene acceso a esta plataforma.");
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && origin !== config.origin) throw new AccessError(403, "Origen no permitido.");
  if (request.headers.get("sec-fetch-site") === "cross-site" && !["GET", "HEAD", "OPTIONS"].includes(request.method)) throw new AccessError(403, "Origen no permitido.");
  return { mode: "cloudflare", email };
}
