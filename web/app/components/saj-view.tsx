"use client";
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button } from "@/ui";
import { RiAlarmWarningLine, RiDashboardLine, RiDownloadLine, RiErrorWarningLine, RiFlashlightLine, RiPulseLine, RiRefreshLine, RiSunLine, RiTempHotLine } from "@remixicon/react";
import AlertasView, { InsigniaSeveridad, SEVERIDAD, useAnomalias, type Evento } from "./alertas-view";
import type { CompareItem } from "./compare-picker";
import DemandChart, { type DemandData } from "./demand-chart";
import { number, timestamp } from "./format";
import HistorySection from "./history-section";
import MeasurementTable from "./measurement-table";
import MeterDetails from "./meter-details";
import PeriodBar, { type Range } from "./period-bar";
import { REFRESCO_MS } from "./refresco";
import Section, { Nota } from "./section";
import StatCard from "./stat-card";

type Field = { key: string; label: string; unit: string; register: string; group: string; aggregation:"mean"|"last" };
type Sample = { transport?: "tcp" | "serial"; timestamp: number; deviceClock: string | null; values: Record<string, number | null>; device: { serial: string; productCode: string; displayFirmware: number | null; mainFirmware: number | null; secondaryFirmware?:number|null; displayHardware?:number|null;mainHardware?:number|null;secondaryHardware?:number|null } };
type Dataset = { demand: DemandData; interval: number; variable: string; connection: {state: string; label: string; lastSeen: number | null}; range: Range; todayEnergy: { date: string; value: number | null; sampleAt: number | null; reason: string | null }; state: "active" | "error" | "stopped" | "no_attempts"; latest: Sample | null; lastAttempt: { timestamp: number; error: string | null } | null; catalog: Field[]; sampleCount: number; success: number | null; points: { time: number; value: number | null }[]; comparison?: Record<string, { time: number; value: number | null }[]>; bucketSeconds?: number };

const preciseNumber = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 3 });
const longDay = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "long", timeZone: "UTC" });
const operation: Record<number, string> = { 1: "En espera", 2: "Generando", 3: "Falla reportada" };
// Cada pestaña es un módulo de la vista: se ve uno a la vez.
const tabs = [
  { id: "resumen", label: "Resumen", corto: "Resumen", icon: RiDashboardLine },
  { id: "alertas", label: "Alertas", corto: "Alertas", icon: RiAlarmWarningLine },
  { id: "vatimetro", label: "Vatímetro", corto: "Vatímetro", icon: RiPulseLine },
  { id: "inversor", label: "Inversor", corto: "Inversor", icon: RiSunLine },
  { id: "datos", label: "Descargas y equipo", corto: "Descargas", icon: RiDownloadLine },
] as const;
type Tab = typeof tabs[number]["id"];
// Mediciones de servicio técnico: plegadas en la tabla del inversor.
const TECHNICAL = ["Diagnóstico", "Códigos de fallas"];

/** Lleva el desplazamiento a una sección, por ejemplo a la gráfica tras elegir una medición. */
function goTo(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
}

export default function SajView() {
  const [tab, setTab] = useState<Tab>("resumen");
  const [hours, setHours] = useState(3);
  const [range, setRange] = useState<Range | null>(null);
  const [variable, setVariable] = useState("ac_power_w");
  const [data, setData] = useState<Dataset | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [compare, setCompare] = useState<CompareItem[]>([]);
  const [meterVariable,setMeterVariable] = useState("meter_l1_current_a");
  const [meterCompare,setMeterCompare] = useState<CompareItem[]>([]);
  const lastQuery = useRef("");
  const semana = useAnomalias(7);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // La pestaña se guarda en la dirección (#vatimetro…) para poder compartirla o recargar.
  useEffect(() => {
    const read = () => { const id = window.location.hash.slice(1); if (tabs.some(t => t.id === id)) setTab(id as Tab); };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const choose = (id: Tab) => { setTab(id); window.history.replaceState(null, "", `#${id}`); };

  useEffect(() => {
    const abort = new AbortController();
    let pending = false;
    // Cambiar de medición o de líneas no vacía la página: solo se reemplaza la gráfica.
    const query = `${hours}|${revision}|${range?.start}|${range?.end}`;
    if (query !== lastQuery.current) { setData(null); setLoading(true); lastQuery.current = query; }
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/saj?hours=${hours}&variable=${variable}${range ? `&start=${range.start}&end=${range.end}` : ""}${compare.map(c => `&compare=${c.key}`).join("")}&meter_variable=${meterVariable}${meterCompare.map(c=>`&meter_compare=${c.key}`).join("")}`, { cache: "no-store", signal: abort.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "No se pudo consultar el inversor");
        if (!abort.signal.aborted) { setData(result); setError(""); }
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Error de consulta");
      } finally {
        pending = false;
        if (!abort.signal.aborted) setLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, REFRESCO_MS);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [hours, variable, revision, range, compare, meterVariable, meterCompare]);

  const latest = data?.latest;
  const value = (key: string, unit = "") => latest?.values[key] == null ? "Sin dato" : `${preciseNumber.format(latest.values[key]!)}${unit ? ` ${unit}` : ""}`;
  const stale = data?.state !== "active";
  const selected = data?.catalog.find(field => field.key === variable);
  const span = range ? `&start=${range.start}&end=${range.end}` : "";
  const rangeKey = `${hours}-${range?.start ?? "live"}-${range?.end ?? "live"}`;
  const rangeLabel = data ? `${timestamp.format(new Date(data.range.start*1000))} — ${timestamp.format(new Date(data.range.end*1000))}` : "";
  const period = (id: string) => data && <PeriodBar id={id} hours={hours} range={range} shown={data.range} onHours={h => { setHours(h); setRange(null); }} onRange={setRange}/>;
  const downloads = [
    { name: "CSV del inversor", text: "Una fila por muestra", href: `/api/saj?hours=${hours}&format=csv${span}` },
    { name: "CSV del vatímetro", text: "La red y cada fase", href: `/api/saj?hours=${hours}&format=csv&dataset=meter${span}` },
    { name: "Datos originales", text: "Ambos equipos, tal como llegaron (NDJSON)", href: `/api/saj?hours=${hours}&format=ndjson&dataset=all${span}` },
  ];
  // Una línea por estado: qué pasa y, si hace falta, qué hacer.
  const hint: Record<string, string> = {
    offline: "Normal de noche. Se reanuda solo cuando el inversor responda.",
    collector_stopped: "Revisa el servicio de captura en la Raspberry.",
    error: "Revisa la conexión entre la Raspberry y el equipo.",
    unknown: "Esperando la primera lectura.",
  };
  const version = (v: number | null | undefined) => v?.toFixed(3) ?? "Sin dato";

  const at = (seconds: number) => timestamp.format(new Date(seconds*1000));
  // «Ver en gráfica» de una alerta: abre la pestaña del equipo con el rango del evento (±30 min, máximo 7 días).
  const verEvento = (e: Evento) => {
    const ahora = Math.floor(Date.now() / 1000);
    const end = Math.min(e.fin + 1800, ahora);
    const start = Math.max(e.inicio - 1800, end - 7 * 86400);
    setRange({ start, end });
    if (e.fuente === "vatimetro") { setMeterVariable(e.variable!); setMeterCompare([]); choose("vatimetro"); goTo("vatimetro-historico"); }
    else { setVariable(e.variable!); setCompare([]); choose("inversor"); goTo("inversor-historico"); }
  };
  const importantes = semana.data ? semana.data.counts.alert + semana.data.counts.warning : 0;
  const ultima = semana.data?.events.find(e => e.severidad !== "info");
  const estado = latest?.values.status == null ? null : operation[latest.values.status] ?? "Desconocido";

  return <div className="space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-title-h5">Inversor SAJ</h1>
      <div className="flex min-w-0 items-center gap-2">
        <Badge.Root size="small" color={data?.state === "active" && !error ? "green" : "gray"}><Badge.Dot/>{error ? "Consulta interrumpida" : data?.connection.label ?? "Consultando"}</Badge.Root>
        <Button.Root size="small" variant="basic" onClick={() => setRevision(r => r+1)} aria-label="Actualizar" title="Actualizar"><Button.Icon as={RiRefreshLine}/><span className="hidden sm:inline">Actualizar</span></Button.Root>
      </div>
    </header>

    <div role="tablist" aria-label="Módulos del inversor" className="unsua-tabs w-full min-w-0 border-b border-stroke-soft-200" onKeyDown={event => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = tabs[(tabs.findIndex(t => t.id === tab) + step + tabs.length) % tabs.length];
      choose(next.id); tabRefs.current[next.id]?.focus();
    }}>
      {tabs.map(t => <button key={t.id} ref={node => { tabRefs.current[t.id] = node; }} type="button" role="tab" id={`pestana-${t.id}`} aria-selected={tab === t.id} aria-controls="vista-inversor" tabIndex={tab === t.id ? 0 : -1} className="unsua-tab -mb-px" onClick={() => choose(t.id)}><t.icon aria-hidden="true"/><span className="sm:hidden">{t.corto}</span><span className="hidden sm:inline">{t.label}</span></button>)}
    </div>

    {error && <Alert.Root status="error" role="alert"><Alert.Icon as={RiErrorWarningLine}/><p>{error}. Se muestran los últimos valores recibidos.</p></Alert.Root>}
    {loading && <p role="status" className="text-paragraph-md text-text-sub-600">Consultando…</p>}

    {data && <div role="tabpanel" id="vista-inversor" aria-labelledby={`pestana-${tab}`} className="space-y-6">
      {tab === "resumen" && <>
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <section className="unsua-card-feature flex flex-col justify-between gap-6 p-5 sm:p-7" aria-label="Energía generada hoy">
            <div className="flex items-start justify-between gap-3"><p className="pt-1 text-label-md unsua-card-feature-muted">Energía de hoy</p><span className="unsua-chip" data-tone="destacado"><RiSunLine aria-hidden="true"/></span></div>
            <div className="space-y-1">
              <p className="text-title-h3 tabular-nums sm:text-title-h2">{data.todayEnergy.value == null ? "Sin dato" : `${number.format(data.todayEnergy.value)} kWh`}</p>
              <p className="text-paragraph-sm unsua-card-feature-muted" title="Contador diario del inversor: cuenta desde su medianoche, sin depender del periodo de las gráficas.">{data.todayEnergy.reason ?? `Contador del inversor · ${at(data.todayEnergy.sampleAt!)}`} · {longDay.format(new Date(`${data.todayEnergy.date}T00:00:00Z`))}</p>
            </div>
          </section>
          <section className="unsua-card flex flex-col gap-5 p-5 sm:p-7" aria-labelledby="estado-titulo">
            <div className="space-y-1.5">
              <h2 id="estado-titulo" className="text-title-h6">{data.connection.label}</h2>
              <p className="text-paragraph-sm text-text-sub-600">{hint[data.connection.state] ?? (latest?.transport === "tcp" ? "Lectura cada minuto por el SEC-C." : "Lectura cada minuto.")}</p>
            </div>
            <dl className="grid grid-cols-2 gap-3">
              <div className="unsua-dato"><dt className="text-label-xs text-text-sub-600">Inversor</dt><dd className="text-label-lg">{estado ?? "Sin dato"}</dd></div>
              <div className="unsua-dato"><dt className="text-label-xs text-text-sub-600">Última respuesta</dt><dd className="text-label-lg tabular-nums">{data.connection.lastSeen != null ? at(data.connection.lastSeen) : "Sin dato"}</dd></div>
            </dl>
            {data.lastAttempt?.error && <details className="text-paragraph-sm text-text-sub-600"><summary className="cursor-pointer">Detalles de la conexión</summary><p className="mt-2 break-words">{data.lastAttempt.error}</p></details>}
          </section>
        </div>

        {semana.data?.available && <section className="unsua-card flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6" aria-labelledby="alertas-resumen">
          <div className="min-w-0 space-y-1.5">
            <h2 id="alertas-resumen" className="text-title-h6">Alertas · últimos 7 días</h2>
            {importantes > 0
              ? <div className="flex flex-wrap items-center gap-2">{(["alert", "warning"] as const).filter(s => semana.data!.counts[s]).map(s => <span key={s} className="flex items-center gap-1.5"><InsigniaSeveridad severidad={s}/><span className="text-label-sm tabular-nums">{semana.data!.counts[s]} {semana.data!.counts[s] === 1 ? SEVERIDAD[s].label.toLowerCase() : SEVERIDAD[s].plural}</span></span>)}{ultima && <span className="text-paragraph-sm text-text-sub-600">Lo último: {ultima.titulo.charAt(0).toLowerCase() + ultima.titulo.slice(1)}, {at(ultima.inicio)}.</span>}</div>
              : <p className="text-paragraph-sm text-text-sub-600">Sin alertas ni avisos{semana.data.counts.info ? ` · ${semana.data.counts.info} ${semana.data.counts.info === 1 ? "informativo" : "informativos"}` : ""}.</p>}
          </div>
          <Button.Root size="small" variant="basic" onClick={() => choose("alertas")}>Ver alertas</Button.Root>
        </section>}

        <section className="space-y-3" aria-labelledby="ahora-titulo">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="ahora-titulo" className="text-title-h6">{stale && latest ? "Último valor" : "Ahora"}</h2>
            {latest && <p className="text-paragraph-sm text-text-sub-600 tabular-nums">{at(latest.timestamp)}</p>}
          </div>
          {latest ? <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{([
            ["Generación AC", value("ac_power_w", "W"), RiFlashlightLine, "sol"], ["PV1 · Potencia DC", value("pv1_power_w", "W"), RiSunLine, "panel"], ["PV2 · Potencia DC", value("pv2_power_w", "W"), RiSunLine, "panel"], ["Disipador", value("heatsink_temperature_c", "°C"), RiTempHotLine, "neutro"],
          ] as const).map(([label, reading, icon, tone]) => <StatCard key={label} label={label} value={reading} icon={icon} tone={tone}/>)}</div>
            : <p className="text-paragraph-md text-text-sub-600">Todavía no hay lecturas del inversor.</p>}
        </section>

        <DemandChart data={data.demand} rangeKey={rangeKey} rangeLabel={rangeLabel} period={period("demanda")} download={`/api/saj?hours=${hours}&format=csv&dataset=flows${span}`}/>
      </>}

      {tab === "alertas" && <AlertasView onVer={verEvento}/>}

      {tab === "vatimetro" && <MeterDetails data={data.demand} variable={meterVariable} compare={meterCompare} onCompare={setMeterCompare} rangeKey={rangeKey} rangeLabel={rangeLabel} period={period("vatimetro")}
        onVariable={key => { setMeterVariable(key); setMeterCompare(previous => previous.filter(c => c.key !== key)); goTo("vatimetro-historico"); }}
        download={`/api/saj?hours=${hours}&format=csv&dataset=meter${span}`}/>}

      {tab === "inversor" && <>
        <HistorySection id="inversor-historico" title="Histórico del inversor"
          options={data.catalog.filter(field => field.key !== "status" || variable === "status")} variable={variable} loaded={data.variable} compare={compare} onCompare={setCompare}
          onVariable={key => { setVariable(key); setCompare(previous => previous.filter(c => c.key !== key)); }}
          points={key => key === data.variable ? data.points : data.comparison?.[key] ?? []} chartKey={`${variable}-${rangeKey}`} period={period("inversor")}
          actions={<Button.Root size="small" variant="basic" onClick={() => window.location.assign(downloads[0].href)}><Button.Icon as={RiDownloadLine}/>CSV</Button.Root>}
          empty={!data.sampleCount && <div className="flex flex-wrap items-center gap-3"><p className="text-paragraph-sm text-text-sub-600">No hay muestras del inversor en este periodo{data.connection.state === "offline" ? "; de noche no responde" : ""}.</p>
            {(hours < 24 || range) && <Button.Root size="xsmall" variant="basic" onClick={() => { setHours(24); setRange(null); }}>Ver las últimas 24 horas</Button.Root>}</div>}
          note={<><p>{rangeLabel} · Bogotá · {number.format(data.sampleCount)} muestras. {data.bucketSeconds ? `Cada punto es ${selected?.aggregation === "last" ? "el último valor" : "la media"} de ${data.bucketSeconds} s.` : ""} Los intervalos con lecturas faltantes quedan vacíos y sin unir. El CSV conserva las muestras individuales.</p><p>Las mediciones con otra unidad se dibujan en su propia gráfica, con el mismo eje de tiempo. Puedes comparar hasta cuatro a la vez.</p></>}/>
        <Section title="Mediciones del inversor">
          <p className="text-paragraph-sm text-text-sub-600">{latest ? `${stale ? "Último valor" : "Ahora"} · ${at(latest.timestamp)}` : "Todavía no hay lecturas del inversor."}</p>
          <MeasurementTable id="inverter-search" catalog={data.catalog} values={latest?.values} selected={variable} technical={TECHNICAL} onSelect={key => { setVariable(key); setCompare(previous => previous.filter(c => c.key !== key)); goTo("inversor-historico"); }}/>
          <Nota title="Sobre estas mediciones">
            <p>Toca un valor para ver su histórico. «Sin dato» indica una lectura no disponible o no validada.</p>
            <p>Las palabras de fallas conservan el código original y no constituyen un diagnóstico eléctrico. El contador energético adicional no tiene un periodo confirmado y no se usa para calcular la energía diaria.</p>
          </Nota>
        </Section>
      </>}

      {tab === "datos" && <>
        <Section title="Descargas">
          {period("descargas")}
          <ul className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">{downloads.map(d => <li key={d.name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
            <div className="min-w-0"><p className="text-label-md">{d.name}</p><p className="text-paragraph-sm text-text-sub-600">{d.text}</p></div>
            <Button.Root size="small" variant="basic" onClick={() => window.location.assign(d.href)} aria-label={`Descargar ${d.name}`}><Button.Icon as={RiDownloadLine}/>Descargar</Button.Root>
          </li>)}</ul>
          <Nota title="Qué incluye cada archivo">
            <p>Los CSV traen todas las mediciones interpretadas de cada equipo, con la hora de Bogotá. Los datos originales reúnen las muestras de ambos equipos tal como llegaron, con su hora, procedencia y registros recibidos, para analizarlas o reinterpretarlas.</p>
            <p>Los registros de temperaturas de fase, sensores reservados y aislamiento sin correspondencia confirmada se conservan en los originales, sin convertirlos en mediciones físicas. Este inversor tiene dos entradas solares monitorizadas; no se añaden canales que no existen en el equipo.</p>
            <p>La gráfica de demanda usa el vatímetro y la generación que comunica el SEC-C. El detalle del inversor conserva sus propias lecturas e identifica cuándo deja de responder.</p>
          </Nota>
        </Section>
        <Section title="Equipo">
          {latest ? <dl className="gap-x-10 sm:columns-2">{([
            ["Modelo", "SAJ R6"], ["Serie", latest.device.serial], ["Producto", latest.device.productCode],
            ["Firmware de pantalla", version(latest.device.displayFirmware)], ["Firmware de control", version(latest.device.mainFirmware)], ["Firmware de control secundario", version(latest.device.secondaryFirmware)],
            ["Hardware de pantalla", version(latest.device.displayHardware)], ["Hardware de control", version(latest.device.mainHardware)], ["Hardware secundario", version(latest.device.secondaryHardware)],
            ["Reloj del inversor", `${latest.deviceClock ?? "No disponible"} (zona horaria no declarada)`], ["Intentos de lectura con éxito", data.success == null ? "Sin dato" : `${number.format(data.success)} %`],
          ] as const).map(([dt, dd]) => <div key={dt} className="flex break-inside-avoid items-baseline justify-between gap-4 border-b border-stroke-soft-200 py-3"><dt className="text-paragraph-sm text-text-sub-600">{dt}</dt><dd className="text-right text-label-sm tabular-nums">{dd}</dd></div>)}</dl>
            : <p className="text-paragraph-md text-text-sub-600">Todavía no hay lecturas del inversor.</p>}
        </Section>
      </>}
    </div>}
  </div>;
}
