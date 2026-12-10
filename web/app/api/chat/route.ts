import { requireAccess } from "../../../lib/require-access";
import { spawn } from "node:child_process";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let busy = false;
const root = path.resolve(process.cwd(), "..");
const headers = { "Cache-Control": "no-store" };

function run(action: "status" | "chat", body = ""): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ process.env.UNSUA_PYTHON ?? path.join(root, ".venv/bin/python"), ["-m", "unsua.agent", action], { cwd: root, env: { ...process.env, OTEL_SDK_DISABLED: "true" }, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", errors = "", settled = false;
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else { try { resolve(JSON.parse(output)); } catch { reject(new Error("Invalid agent response")); } } };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("Agent timeout")); }, action === "status" ? 8000 : 38000);
    child.stdout.on("data", chunk => { output += chunk.toString(); if (output.length > 2_000_000) { child.kill("SIGKILL"); finish(new Error("Response too large")); } });
    child.stderr.on("data", chunk => { errors = (errors + chunk.toString()).slice(-4000); });
    child.on("error", error => finish(error));
    child.on("close", code => { if (code !== 0) { console.error(errors); finish(new Error("Agent process failed")); } else finish(); });
    child.stdin.on("error", () => {});
    child.stdin.end(body);
  });
}
export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  try { return NextResponse.json(await run("status"), { headers }); }
  catch { return NextResponse.json({ available: false, message: "No se pudo consultar el agente" }, { status: 503, headers }); }
}
export async function POST(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  if (busy) return NextResponse.json({ error: "El agente está atendiendo otra consulta. Inténtalo de nuevo en unos segundos." }, { status: 429, headers });
  const body = await request.text();
  if (Buffer.byteLength(body) > 65536) return NextResponse.json({ error: "Consulta demasiado grande" }, { status: 413, headers });
  try { JSON.parse(body); } catch { return NextResponse.json({ error: "JSON inválido" }, { status: 400, headers }); }
  busy = true;
  try {
    const result = await run("chat", body);
    return NextResponse.json(result, { status: result.invalid ? 400 : result.error ? 503 : 200, headers });
  } catch (error) { console.error(error); return NextResponse.json({ error: "El agente no pudo responder a tiempo. Inténtalo con una pregunta más concreta." }, { status: 503, headers }); }
  finally { busy = false; }
}
