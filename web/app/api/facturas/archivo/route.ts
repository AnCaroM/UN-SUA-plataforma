import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "../../../../lib/require-access";
import { root, runPython } from "../../../../lib/python-cli";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const MAX_BYTES = 8 * 1024 * 1024;
const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic" };
const dir = () => process.env.UNSUA_FACTURAS_ARCHIVOS ?? path.join(root, "data/facturas-archivos");
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

/** El tipo sale del contenido, no del nombre ni de lo que diga el navegador. */
function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && ["heic", "heix", "mif1", "msf1"].includes(ascii(8, 12))) return "image/heic";
  return null;
}

// Sube un original (PDF o foto) de una factura ya guardada: multipart con factura_id y archivo.
export async function POST(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024) return fail("El archivo pesa más de 8 MB.", 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return fail("No se pudo leer el archivo."); }
  const id = Number(form.get("factura_id"));
  const file = form.get("archivo");
  if (!Number.isInteger(id) || id < 1) return fail("Factura inválida.");
  if (!(file instanceof File) || file.size === 0) return fail("Elige un archivo.");
  if (file.size > MAX_BYTES) return fail("El archivo pesa más de 8 MB.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const tipo = sniff(bytes);
  if (!tipo) return fail("Sube un PDF o una foto (JPG, PNG, WebP o HEIC).");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const final = path.join(dir(), `${sha256}${EXT[tipo]}`);
  try {
    await mkdir(dir(), { recursive: true, mode: 0o700 });
    const temp = `${final}.${process.pid}.tmp`;
    await writeFile(temp, bytes, { mode: 0o600 });
    await rename(temp, final);
    await chmod(final, 0o600);
  } catch (error) { console.error(error); return fail("No se pudo guardar el archivo en este equipo.", 500); }
  try {
    const result = await runPython("unsua.facturas", "apply", JSON.stringify({ accion: "registrar_archivo", factura_id: id, tipo, sha256, nombre: file.name.slice(0, 200) }));
    return NextResponse.json(result, { status: result.invalid ? 400 : 200, headers });
  } catch (error) { console.error(error); return fail("No se pudo registrar el archivo.", 500); }
}

// Descarga o muestra un original: ?id=N (y &descargar=1 para guardarlo).
export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  const id = Number(request.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) return fail("Archivo inválido.");
  try {
    const info = await runPython("unsua.facturas", "apply", JSON.stringify({ accion: "archivo", id }));
    if (info.invalid) return fail(String(info.error), 404);
    const ruta = String(info.ruta);
    if (path.dirname(path.resolve(ruta)) !== path.resolve(dir())) return fail("Archivo inválido.", 404);
    const bytes = await readFile(ruta);
    const nombre = String(info.nombre).replace(/[^\w.\- ]+/g, "_") || "factura";
    const disposition = request.nextUrl.searchParams.get("descargar") === "1" ? "attachment" : "inline";
    // El visor de PDF del navegador no abre dentro de un sandbox; las imágenes sí.
    const csp = info.tipo === "application/pdf" ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
    return new Response(new Uint8Array(bytes), { headers: {
      ...headers, "Content-Type": String(info.tipo), "Content-Disposition": `${disposition}; filename="${nombre}"`,
      "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) { console.error(error); return fail("No se pudo leer el archivo.", 500); }
}
