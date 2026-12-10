import { NextRequest, NextResponse } from "next/server";
import { runPython } from "../../../../lib/python-cli";
import { requireAccess } from "../../../../lib/require-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const SEVERIDADES = ["info", "warning", "alert"];

/** Anomalías detectadas en un periodo (máximo 30 días). Solo lectura; ver docs/anomalias.md. */
export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  const q = request.nextUrl.searchParams;
  const ahora = Math.floor(Date.now() / 1000);
  const end = Number(q.get("end") ?? ahora);
  const start = Number(q.get("start") ?? end - 7 * 86400);
  const severidad = q.get("min_severity") ?? "info";
  if (![start, end].every(Number.isInteger) || start <= 0 || start >= end || end - start > 30 * 86400 || end > ahora + 60 || !SEVERIDADES.includes(severidad)) {
    return NextResponse.json({ error: "Periodo inválido (máximo 30 días) o severidad inválida" }, { status: 400, headers });
  }
  try {
    // La radiación satelital puede tardar hasta 5 s la primera vez que se pide un día.
    const data = await runPython("unsua.anomalias", "read", "", 30000, ["--start", String(start), "--end", String(end), "--min-severity", severidad]);
    return NextResponse.json(data, { headers });
  } catch (error) {
    console.error("Anomalías:", error);
    return NextResponse.json({ error: "No se pudieron revisar las anomalías" }, { status: 500, headers });
  }
}
