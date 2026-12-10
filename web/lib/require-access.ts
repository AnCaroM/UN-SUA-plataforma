import { NextResponse, type NextRequest } from "next/server";
import { AccessError, accessConfig, authorize } from "./access.mjs";
import { authPageHtml } from "./auth-page.mjs";

const noStore = { "Cache-Control": "private, no-store" };

/** Una navegación del navegador recibe una página; una petición de API, JSON. */
function wantsPage(request: NextRequest) {
  return request.headers.get("sec-fetch-dest") === "document" || (request.headers.get("accept") ?? "").startsWith("text/html");
}

export async function accessIdentity(request: NextRequest) {
  try { return { identity: await authorize(request, accessConfig()), response: null }; }
  catch (error) {
    const status = error instanceof AccessError ? error.status : 403;
    const message = error instanceof AccessError ? error.message : "Acceso no permitido.";
    if (wantsPage(request)) {
      let mode: "local" | "cloudflare" | "unknown" = "unknown";
      try { mode = accessConfig().mode as "local" | "cloudflare"; } catch {}
      const html = authPageHtml({ status, message, mode, path: request.nextUrl.pathname + request.nextUrl.search });
      return { identity: null, response: new NextResponse(html, { status, headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } }) };
    }
    return { identity: null, response: NextResponse.json({ error: message }, { status, headers: noStore }) };
  }
}
export async function requireAccess(request: NextRequest) {
  return (await accessIdentity(request)).response;
}
