import { readLogo } from "../../../../../lib/branding-store.mjs";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ slot: string }> }) {
  const { slot } = await params;
  if (slot !== "claro" && slot !== "oscuro") return new Response("No encontrado", { status: 404 });
  const logo = await readLogo(slot);
  if (!logo) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "Content-Type": logo.type,
      "Cache-Control": "private, no-store",
      // Un SVG subido no debe ejecutar nada aunque se abra directamente.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
