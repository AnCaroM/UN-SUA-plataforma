import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "../../../lib/require-access";
import { runPython } from "../../../lib/python-cli";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
// Los originales se suben por /api/facturas/archivo.
const ACTIONS = new Set(["guardar", "revisar", "borrar", "borrar_archivo", "historial"]);

export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  try { return NextResponse.json(await runPython("unsua.facturas", "overview"), { headers }); }
  catch (error) { console.error(error); return NextResponse.json({ error: "No se pudieron consultar las facturas" }, { status: 500, headers }); }
}

export async function POST(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  const body = await request.text();
  if (Buffer.byteLength(body) > 262144) return NextResponse.json({ error: "Solicitud demasiado grande" }, { status: 413, headers });
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400, headers }); }
  if (!payload || typeof payload !== "object" || !ACTIONS.has((payload as { accion?: unknown }).accion as string)) return NextResponse.json({ error: "Acción desconocida" }, { status: 400, headers });
  try {
    const result = await runPython("unsua.facturas", "apply", body);
    return NextResponse.json(result, { status: result.invalid ? 400 : 200, headers });
  } catch (error) { console.error(error); return NextResponse.json({ error: "No se pudo guardar la factura" }, { status: 500, headers }); }
}
