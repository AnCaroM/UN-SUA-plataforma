import { spawn } from "node:child_process";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "../../../lib/require-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const root = path.resolve(process.cwd(), "..");
const headers = { "Cache-Control": "private, no-store" };
const ACTIONS = new Set(["configurar", "lectura", "borrar_lectura", "factura", "borrar_factura"]);

/** Ejecuta `python -m unsua.medidor`. Solo lee saj.sqlite3; escribe en medidor.sqlite3. */
function run(action: "overview" | "apply", body = ""): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ process.env.UNSUA_PYTHON ?? path.join(root, ".venv/bin/python"), ["-m", "unsua.medidor", action], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", errors = "", settled = false;
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else { try { resolve(JSON.parse(output)); } catch { reject(new Error("Respuesta inválida del medidor")); } } };
    // Tras una actualización, la primera consulta puede recalcular varias semanas de horas.
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("Tiempo agotado")); }, 45000);
    child.stdout.on("data", chunk => { output += chunk.toString(); if (output.length > 8_000_000) { child.kill("SIGKILL"); finish(new Error("Respuesta demasiado grande")); } });
    child.stderr.on("data", chunk => { errors = (errors + chunk.toString()).slice(-4000); });
    child.on("error", error => finish(error));
    child.on("close", code => { if (code !== 0) { console.error("Medidor:", errors); finish(new Error("Falló el proceso del medidor")); } else finish(); });
    child.stdin.on("error", () => {});
    child.stdin.end(body);
  });
}

export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  try { return NextResponse.json(await run("overview"), { headers }); }
  catch (error) { console.error(error); return NextResponse.json({ error: "No se pudo consultar el medidor" }, { status: 500, headers }); }
}

export async function POST(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  const body = await request.text();
  if (Buffer.byteLength(body) > 65536) return NextResponse.json({ error: "Solicitud demasiado grande" }, { status: 413, headers });
  let payload: unknown;
  try { payload = JSON.parse(body); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400, headers }); }
  if (!payload || typeof payload !== "object" || !ACTIONS.has((payload as { accion?: unknown }).accion as string)) return NextResponse.json({ error: "Acción desconocida" }, { status: 400, headers });
  try {
    const result = await run("apply", body);
    return NextResponse.json(result, { status: result.invalid ? 400 : 200, headers });
  } catch (error) { console.error(error); return NextResponse.json({ error: "No se pudo guardar en el medidor" }, { status: 500, headers }); }
}
