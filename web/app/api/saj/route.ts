import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "../../../lib/require-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const run = promisify(execFile);

export async function GET(request: NextRequest) {
  const denied = await requireAccess(request);
  if (denied) return denied;
  const hours = request.nextUrl.searchParams.get("hours") ?? "24";
  const variable = request.nextUrl.searchParams.get("variable") ?? "ac_power_w";
  const format = request.nextUrl.searchParams.get("format") ?? "json";
  const dataset = request.nextUrl.searchParams.get("dataset") ?? "inverter";
  const meterVariable = request.nextUrl.searchParams.get("meter_variable") ?? "grid_power_w";
  const meterCompare = request.nextUrl.searchParams.getAll("meter_compare");
  const compare = request.nextUrl.searchParams.getAll("compare");
  if (!["inverter", "flows", "meter", "all"].includes(dataset) || (dataset === "all" && format !== "ndjson") || !["1", "3", "6", "12", "24", "168"].includes(hours) || !/^[a-z0-9_]{1,50}$/.test(variable) || !["json", "csv", "ndjson"].includes(format) || !/^[a-z0-9_]{1,50}$/.test(meterVariable) || meterCompare.length > 3 || meterCompare.some(c => !/^[a-z0-9_]{1,50}$/.test(c)) || compare.length > 3 || compare.some(c => !/^[a-z0-9_]{1,50}$/.test(c))) {
    return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
  }
  const start = request.nextUrl.searchParams.get("start");
  const end = request.nextUrl.searchParams.get("end");
  if ((start === null) !== (end === null) || (start !== null && (!/^\d{1,12}$/.test(start) || !/^\d{1,12}$/.test(end!) || Number(start) >= Number(end) || Number(end)-Number(start)>604800 || Number(end)>Math.floor(Date.now()/1000)))) {
    return NextResponse.json({ error: "Rango horario inválido" }, { status: 400 });
  }
  const range = start === null ? [] : ["--start",start,"--end",end!];
  const root = path.resolve(process.cwd(), "..");
  const python = process.env.UNSUA_PYTHON ?? path.join(root, ".venv", "bin", "python");
  if (format === "ndjson") {
    // Stream retained frames without buffering the entire seven-day download.
    const child = spawn(/* turbopackIgnore: true */ python, [path.join(process.cwd(), "scripts/saj.py"), "raw", "--hours", hours, "--dataset", dataset === "flows" ? "meter" : dataset, ...range], {cwd:root,stdio:["ignore","pipe","pipe"]});
    const output = new PassThrough();
    child.stdout.pipe(output, {end:false});
    let failure = "";
    child.stderr.on("data", chunk => { if (failure.length < 2048) failure += String(chunk).slice(0,2048-failure.length); });
    const abort = () => { child.kill("SIGTERM"); output.destroy(new Error("Descarga cancelada")); };
    request.signal.addEventListener("abort",abort,{once:true});
    const timer = setTimeout(abort,120000);
    child.on("error", error => output.destroy(error));
    child.on("close", code => {
      clearTimeout(timer); request.signal.removeEventListener("abort",abort);
      if (code === 0) output.end();
      else { console.error("SAJ original export failed",failure); output.destroy(new Error("No se pudo completar la descarga de originales")); }
    });
    output.on("close", () => { if (child.exitCode === null) child.kill("SIGTERM"); });
    return new NextResponse(Readable.toWeb(output) as ReadableStream<Uint8Array>, {headers:{"Cache-Control":"private, no-store","Content-Type":"application/x-ndjson; charset=utf-8","Content-Disposition":`attachment; filename="unsua-originales-${dataset}-${hours}h.ndjson"`}});
  }
  try {
    const { stdout } = await run(python, [path.join(process.cwd(), "scripts/saj.py"), format === "csv" ? "export" : "read", "--hours", hours, "--variable", variable, ...range, ...(dataset === "flows" || dataset === "meter" ? ["--flows"] : []), "--meter-variable", meterVariable, ...meterCompare.flatMap(c => ["--meter-compare",c]), ...(format === "csv" ? [] : compare.flatMap(c => ["--compare", c]))], { cwd: root, timeout: 20000, maxBuffer: 32 * 1024 * 1024 });
    const headers = { "Cache-Control": "private, no-store" };
    if (format === "csv") return new NextResponse(stdout, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="unsua-${(dataset === "flows" || dataset === "meter") ? "vatimetro" : "saj"}-${hours}h.csv"` } });
    return NextResponse.json(JSON.parse(stdout), { headers });
  } catch (error) {
    if ((error as { code?: number }).code === 2) return NextResponse.json({ error: "Variable inválida" }, { status: 400 });
    console.error("SAJ database read failed", error);
    return NextResponse.json({ error: "No se pudo consultar el histórico del inversor" }, { status: 500 });
  }
}
