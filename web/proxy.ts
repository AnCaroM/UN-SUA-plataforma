import { NextResponse, type NextRequest } from "next/server";
import { requireAccess } from "./lib/require-access";
import { isPublicBrandAsset, publicKind } from "./lib/access.mjs";

// Cover all pages, RSC requests, APIs and assets; do not exclude dotted API paths.
// Only the brand images in public/marca are public (Cloudflare's login page loads them).
export async function proxy(request: NextRequest) {
  if (isPublicBrandAsset(request.method, request.nextUrl.pathname)) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "public, max-age=86400");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    response.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    return response;
  }
  // La página de inicio y sus recursos son públicos (Cloudflare los deja pasar sin sesión).
  const publico = publicKind(request.method, request.nextUrl.pathname);
  if (!publico) {
    const denied = await requireAccess(request);
    if (denied) return denied;
  }
  const response = NextResponse.next();
  // La página depende de la cookie de tema. En producción el código compilado lleva hash en
  // el nombre y no cambia nunca; en desarrollo conserva el nombre al editarlo, así que no se
  // guarda. Las fotos, logos e iconos conservan su nombre y se revalidan cada hora.
  const conHash = request.nextUrl.pathname.startsWith("/_next/static/") && process.env.NODE_ENV === "production";
  response.headers.set("Cache-Control", publico !== "estatico" ? "private, no-store" : conHash ? "public, max-age=31536000, immutable" : process.env.NODE_ENV === "production" ? "public, max-age=3600" : "no-store");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}
