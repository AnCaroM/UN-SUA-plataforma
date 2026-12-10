import { spawn } from "node:child_process";
import path from "node:path";

export const root = path.resolve(process.cwd(), "..");

/** Ejecuta `python -m <modulo> <accion> [args]` con un JSON por stdin y devuelve el JSON que imprime. */
export function runPython(module: string, action: string, body = "", timeoutMs = 20000, args: string[] = []): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ process.env.UNSUA_PYTHON ?? path.join(root, ".venv/bin/python"), ["-m", module, action, ...args], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", errors = "", settled = false;
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (error) reject(error); else { try { resolve(JSON.parse(output)); } catch { reject(new Error(`Respuesta inválida de ${module}`)); } } };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("Tiempo agotado")); }, timeoutMs);
    child.stdout.on("data", chunk => { output += chunk.toString(); if (output.length > 16_000_000) { child.kill("SIGKILL"); finish(new Error("Respuesta demasiado grande")); } });
    child.stderr.on("data", chunk => { errors = (errors + chunk.toString()).slice(-4000); });
    child.on("error", error => finish(error));
    child.on("close", code => { if (code !== 0) { console.error(`${module}:`, errors); finish(new Error(`Falló ${module}`)); } else finish(); });
    child.stdin.on("error", () => {});
    child.stdin.end(body);
  });
}
