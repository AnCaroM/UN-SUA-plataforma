import { NextResponse, type NextRequest } from "next/server";
import { LOGO_MAX_BYTES, LOGO_SLOTS, TEXT_LIMITS, cleanText, isLogoChoice, sniffImage, type LogoSlot } from "../../../lib/branding-options.mjs";
import { readBranding, saveBranding } from "../../../lib/branding-store.mjs";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

export async function GET() {
  return NextResponse.json(await readBranding(), { headers });
}

// Recibe multipart/form-data: logo, subtitulo, etiqueta, institucion,
// logoClaro / logoOscuro (archivos) y quitarClaro / quitarOscuro ("1").
export async function PUT(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 2 * LOGO_MAX_BYTES + 64 * 1024) return fail("Los archivos superan el tamaño permitido.", 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return fail("No se pudo leer el formulario."); }

  const logo = form.get("logo");
  if (!isLogoChoice(logo)) return fail("Elige una opción de logotipo válida.");
  const texts = Object.fromEntries((Object.keys(TEXT_LIMITS) as (keyof typeof TEXT_LIMITS)[]).map(key => [key, cleanText(form.get(key), TEXT_LIMITS[key]) ?? ""]));

  const files: Partial<Record<LogoSlot, { bytes: Uint8Array; type: string } | null>> = {};
  for (const slot of LOGO_SLOTS) {
    const name = slot === "claro" ? "Claro" : "Oscuro";
    const file = form.get(`logo${name}`);
    if (file instanceof File && file.size > 0) {
      if (file.size > LOGO_MAX_BYTES) return fail(`El logotipo para fondo ${slot} pesa más de 512 KB.`, 413);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = sniffImage(bytes);
      if (!type) return fail(`El logotipo para fondo ${slot} debe ser SVG, PNG o WebP.`);
      files[slot] = { bytes, type };
    } else if (form.get(`quitar${name}`) === "1") {
      files[slot] = null;
    }
  }

  const current = await readBranding();
  const willHaveLight = files.claro !== undefined ? files.claro !== null : current.propio.claro !== null;
  if (logo === "propio" && !willHaveLight) return fail("Sube el logotipo para fondo claro o elige un logotipo del kit.");

  try {
    return NextResponse.json(await saveBranding({ ...current, ...texts, logo }, files), { headers });
  } catch (error) {
    console.error("No se pudo guardar la personalización de marca:", error);
    return fail("No se pudieron guardar los cambios en este equipo. Revisa los permisos de la carpeta data.", 500);
  }
}
