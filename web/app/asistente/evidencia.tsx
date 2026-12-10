"use client";

// Gráficas y cifras de cada respuesta, dibujadas con los resultados de las
// herramientas que consultó el asistente (no con lo que redactó el modelo).

import { useId, type ReactNode } from "react";
import { Badge } from "@/ui";
import { Chart } from "@/ui/chart";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, XAxis, YAxis } from "recharts";

export type Herramienta = { name: string; arguments?: Record<string, unknown>; result?: unknown };
type Obj = Record<string, unknown>;

const ZONA = "America/Bogota";
const num = (v: number, d = 1) => new Intl.NumberFormat("es-CO", { maximumFractionDigits: d }).format(v);
const hora = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false });
const diaCorto = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, day: "numeric", month: "short" });
const diaSemana = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", weekday: "short", day: "numeric" });
const esNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const obj = (v: unknown): Obj => (v && typeof v === "object" ? v as Obj : {});

const NOMBRES: Record<string, string> = {
  ac_power_w: "Potencia AC del inversor", heatsink_temperature_c: "Temperatura del disipador", internal_temperature_c: "Temperatura interna",
  daily_energy_kwh: "Energía del día", pv1_power_w: "Potencia PV1", pv2_power_w: "Potencia PV2", pv1_voltage_v: "Voltaje PV1", pv2_voltage_v: "Voltaje PV2",
  l1_voltage_v: "Voltaje L1", l2_voltage_v: "Voltaje L2", l3_voltage_v: "Voltaje L3", l1_frequency_hz: "Frecuencia L1", power_factor: "Factor de potencia",
  demand_power_w: "Demanda", import_power_w: "Importación de la red", export_power_w: "Exportación a la red", generation_power_w: "Generación (vatímetro)",
  grid_power_w: "Intercambio neto con la red", reported_load_power_w: "Carga reportada", energy: "Energía generada",
};
export const nombreVariable = (v: string) => NOMBRES[v] ?? v.replaceAll("_", " ");

/** Fecha local (AAAA-MM-DD) de un ISO con zona. */
const fechaDe = (iso: string) => iso.slice(0, 10);
const horaDe = (iso: string) => iso.slice(11, 16);

function etiquetaPeriodo(start: string, end: string, consultada?: string): string {
  const hoy = consultada ? fechaDe(consultada) : "";
  const desdeMedianoche = horaDe(start) === "00:00";
  const finMedianoche = horaDe(end) === "00:00";
  if (desdeMedianoche && fechaDe(start) === hoy && fechaDe(end) === hoy) return `Hoy · hasta ${horaDe(end)}`;
  if (desdeMedianoche && finMedianoche && fechaDe(end) === hoy && Date.parse(end) - Date.parse(start) === 86400000) return "Ayer";
  const d = (iso: string) => diaCorto.format(new Date(iso));
  return fechaDe(start) === fechaDe(end) ? `${d(start)} · ${horaDe(start)}–${horaDe(end)}` : `${d(start)} – ${d(end)}`;
}

function Tarjeta({ titulo, detalle, children, extra }: { titulo: ReactNode; detalle?: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return <figure className="asis-evidencia">
    <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="text-label-sm text-text-strong-950">{titulo}</span>
      {extra}
    </figcaption>
    {detalle && <p className="text-paragraph-xs text-text-sub-600">{detalle}</p>}
    {children}
  </figure>;
}

function Cifra({ etiqueta, valor, unidad, tono }: { etiqueta: string; valor: number | null | undefined; unidad: string; tono?: string }) {
  return <div className="asis-cifra-tile">
    <span className="flex items-center gap-1.5 text-paragraph-xs text-text-sub-600">{tono && <span aria-hidden="true" className="size-2 rounded-full" style={{ background: tono }}/>}{etiqueta}</span>
    <span className="text-title-h6 tabular-nums text-text-strong-950">{esNum(valor) ? num(valor, Math.abs(valor) >= 100 ? 0 : 2) : "Sin dato"}{esNum(valor) && <span className="ml-1 text-paragraph-sm text-text-sub-600">{unidad}</span>}</span>
  </div>;
}

/* ---------- Estado actual ---------- */

function Estado({ r, consultada }: { r: Obj; consultada?: string }) {
  const v = obj(r.values), hoy = obj(r.today_energy), demanda = obj(obj(r.demand).latest), dv = obj(demanda.values);
  const ts = esNum(r.timestamp) ? r.timestamp : null;
  const vieja = r.stale === true;
  const edad = ts && consultada ? Math.max(0, Math.round((Date.parse(consultada) / 1000 - ts) / 60)) : null;
  const gen = esNum(dv.generation_power_w) ? dv.generation_power_w : null, imp = esNum(dv.import_power_w) ? dv.import_power_w : null;
  const exp = esNum(dv.export_power_w) ? dv.export_power_w : null, dem = esNum(dv.demand_power_w) ? dv.demand_power_w : null;
  const solar = gen != null && dem != null ? Math.min(gen, dem) : null;
  return <Tarjeta titulo="Lectura más reciente"
    extra={<span className={`asis-chip ${vieja ? "asis-chip-aviso" : "asis-chip-ok"}`}><span className="asis-punto" aria-hidden="true"/>{vieja ? "Inversor sin lectura reciente" : "En vivo"}</span>}
    detalle={ts ? `Inversor SAJ · ${hora.format(new Date(ts * 1000))} · Bogotá${edad != null && edad > 2 ? ` · hace ${edad >= 120 ? `${Math.round(edad / 60)} h` : `${edad} min`}` : ""}` : "El inversor no tiene lecturas guardadas"}>
    <div className="asis-cifras">
      <Cifra etiqueta="Potencia AC" valor={v.ac_power_w as number} unidad="W"/>
      <Cifra etiqueta="Energía hoy" valor={(hoy.value ?? v.daily_energy_kwh) as number} unidad="kWh"/>
      <Cifra etiqueta="Disipador" valor={v.heatsink_temperature_c as number} unidad="°C"/>
    </div>
    {dem != null && <div className="mt-4 space-y-2">
      <p className="flex flex-wrap justify-between gap-2 text-paragraph-xs text-text-sub-600"><span className="text-label-xs text-text-strong-950">De dónde viene la demanda ahora</span><span>Vatímetro SEC-C{esNum(demanda.timestamp) ? ` · ${hora.format(new Date(demanda.timestamp * 1000))}` : ""}</span></p>
      <div className="asis-flujo" role="img" aria-label={`Demanda de ${num(dem, 0)} W: ${num(solar ?? 0, 0)} W solares y ${num(imp ?? 0, 0)} W de la red.`}>
        {dem > 0 && solar != null && solar > 0 && <span style={{ flexGrow: solar, background: "var(--color-flow-generation)" }}/>}
        {dem > 0 && imp != null && imp > 0 && <span style={{ flexGrow: imp, background: "var(--color-flow-import)" }}/>}
        {dem <= 0 && <span style={{ flexGrow: 1, background: "var(--color-stroke-soft-200)" }}/>}
      </div>
      <div className="asis-cifras">
        <Cifra etiqueta="Demanda" valor={dem} unidad="W" tono="var(--color-flow-demand)"/>
        <Cifra etiqueta="Solar" valor={solar} unidad="W" tono="var(--color-flow-generation)"/>
        <Cifra etiqueta="Red" valor={imp} unidad="W" tono="var(--color-flow-import)"/>
        {exp != null && exp > 0 && <Cifra etiqueta="Exportación" valor={exp} unidad="W" tono="var(--color-flow-export)"/>}
      </div>
    </div>}
  </Tarjeta>;
}

/* ---------- Histórico ---------- */

function Historico({ r, animar }: { r: Obj; animar: boolean }) {
  const id = useId().replace(/:/g, "");
  const puntos = (Array.isArray(r.points) ? r.points : []).map(obj).filter(p => esNum(p.time)) as { time: number; value: number | null }[];
  const unidad = String(r.unit ?? ""), variable = String(r.variable ?? "");
  const resumen = obj(r.summary);
  if (r.empty || puntos.length < 2) return <Tarjeta titulo={nombreVariable(variable)} detalle="No hay lecturas en ese periodo."><span/></Tarjeta>;
  // Los huecos sin lecturas quedan vacíos: se inserta un punto nulo donde falta más de un intervalo.
  const pasos = puntos.slice(1).map((p, i) => p.time - puntos[i].time).sort((a, b) => a - b);
  const paso = pasos[Math.floor(pasos.length / 2)] || 300;
  const datos: { time: number; value: number | null }[] = [];
  puntos.forEach((p, i) => { if (i && p.time - puntos[i - 1].time > paso * 1.5) datos.push({ time: puntos[i - 1].time + paso, value: null }); datos.push(p); });
  // El eje cubre el periodo consultado (se ven los tramos sin datos) con marcas en horas redondas de Bogotá.
  const desde = typeof r.start === "string" ? Math.min(Date.parse(r.start) / 1000, puntos[0].time) : puntos[0].time;
  const hasta = typeof r.end_exclusive === "string" ? Math.max(Date.parse(r.end_exclusive) / 1000, puntos.at(-1)!.time) : puntos.at(-1)!.time;
  const largo = hasta - desde > 2 * 86400;
  const eje = (t: number) => (largo ? diaCorto : hora).format(new Date(t * 1000));
  const salto = [3600, 7200, 10800, 14400, 21600, 43200, 86400, 172800, 345600, 604800].find(x => (hasta - desde) / x <= 6) ?? 604800;
  const marcas: number[] = [];
  for (let t = Math.ceil((desde - 18000) / salto) * salto + 18000; t <= hasta; t += salto) marcas.push(t);
  const periodo = typeof r.start === "string" && typeof r.end_exclusive === "string" ? etiquetaPeriodo(r.start, r.end_exclusive, r.end_exclusive) : "";
  const fuente = String(r.source ?? "").includes("meter") ? "Vatímetro SEC-C" : "Inversor SAJ";
  return <Tarjeta titulo={`${nombreVariable(variable)} · ${unidad}`} detalle={`${fuente}${periodo ? ` · ${periodo}` : ""} · ${num(Number(r.sample_count ?? puntos.length), 0)} lecturas${paso === 300 ? " · promedio cada 5 min" : paso >= 86000 ? " · por día" : ""}`}>
    <div role="img" aria-label={`${nombreVariable(variable)}: mínimo ${num(Number(resumen.min))}, media ${num(Number(resumen.mean))} y máximo ${num(Number(resumen.max))} ${unidad}.`}>
      <Chart.Container config={{ v: { label: nombreVariable(variable), color: "var(--color-chart-1)" } }} className="aspect-auto h-44 w-full sm:h-52">
        <AreaChart data={datos} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs><linearGradient id={`g${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--color-v)" stopOpacity={0.28}/><stop offset="100%" stopColor="var(--color-v)" stopOpacity={0.02}/></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
          <XAxis dataKey="time" type="number" domain={[desde, hasta]} ticks={marcas} tickFormatter={eje} tickLine={false} axisLine={false} minTickGap={24}/>
          <YAxis width={48} tickFormatter={v => num(Number(v), 0)} tickLine={false} axisLine={false}/>
          <Chart.Tooltip cursor={{ stroke: "var(--color-stroke-sub-300)" }} content={({ active, payload, label }) => active && payload?.length ? <div className="asis-tooltip"><span className="text-text-sub-600">{diaCorto.format(new Date(Number(label) * 1000))}{paso >= 86000 ? "" : ` · ${hora.format(new Date(Number(label) * 1000))}`}</span><strong className="tabular-nums">{payload[0].value == null ? "Sin dato" : `${num(Number(payload[0].value))} ${unidad}`}</strong></div> : null}/>
          <Area type="monotoneX" dataKey="value" name="v" stroke="var(--color-v)" strokeWidth={2} fill={`url(#g${id})`} connectNulls={false} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--color-bg-white-0)" }} isAnimationActive={animar} animationDuration={900}/>
        </AreaChart>
      </Chart.Container>
    </div>
    {esNum(resumen.mean) && <div className="asis-cifras">
      <Cifra etiqueta="Mínimo" valor={resumen.min as number} unidad={unidad}/>
      <Cifra etiqueta="Media" valor={resumen.mean as number} unidad={unidad}/>
      <Cifra etiqueta="Máximo" valor={resumen.max as number} unidad={unidad}/>
    </div>}
  </Tarjeta>;
}

/* ---------- Energía ---------- */

function Energia({ r, animar }: { r: Obj; animar: boolean }) {
  if (r.available === false) return <Tarjeta titulo="Energía generada" detalle={String(r.reason ?? "No se pudo calcular la energía de ese periodo.")}><span/></Tarjeta>;
  const periodos = (Array.isArray(r.periods) ? r.periods : []).map(obj) as { period: string; energy: number }[];
  const start = String(r.start ?? ""), end = String(r.end_exclusive ?? "");
  const hoy = fechaDe(end);
  const total = esNum(r.total) ? r.total : null;
  // Por día: todos los días del rango, también los que no tienen dato.
  let filas: { periodo: string; energia: number | null; parcial: boolean }[] = periodos.map(p => ({ periodo: p.period, energia: p.energy, parcial: p.period === hoy }));
  if (r.grouping === "day" && start && end) {
    const porDia = new Map(periodos.map(p => [p.period, p.energy]));
    filas = [];
    for (let d = new Date(`${fechaDe(start)}T12:00:00Z`); d.toISOString().slice(0, 10) <= hoy && filas.length < 40; d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10);
      if (k === hoy && horaDe(end) === "00:00") break;
      filas.push({ periodo: k, energia: porDia.get(k) ?? null, parcial: k === hoy && horaDe(end) !== "00:00" });
    }
  }
  const conDato = filas.filter(f => f.energia != null).length;
  const etiqueta = (k: string) => k.length === 10 ? diaSemana.format(new Date(`${k}T12:00:00Z`)) : k;
  const titulo = filas.length === 1 ? (filas[0].parcial ? "Energía generada hoy" : `Energía generada · ${etiqueta(filas[0].periodo)}`) : "Energía generada por día";
  return <Tarjeta titulo={titulo}
    extra={total != null ? <span className="text-title-h6 tabular-nums text-text-strong-950">{num(total, 2)}<span className="ml-1 text-paragraph-sm text-text-sub-600">kWh</span></span> : undefined}
    detalle={`Contador diario del inversor SAJ${filas.length > 1 ? ` · ${conDato} de ${filas.length} días con datos` : ""}${filas.some(f => f.parcial) ? " · hoy va parcial" : ""}`}>
    {filas.length > 1 && <div role="img" aria-label={filas.map(f => `${etiqueta(f.periodo)}: ${f.energia == null ? "sin dato" : `${num(f.energia, 2)} kWh`}`).join("; ")}>
      <Chart.Container config={{ e: { label: "Energía", color: "var(--color-chart-1)" } }} className="aspect-auto h-44 w-full sm:h-52">
        <BarChart data={filas} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
          <XAxis dataKey="periodo" tickFormatter={etiqueta} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8}/>
          <YAxis width={40} tickFormatter={v => num(Number(v), 0)} tickLine={false} axisLine={false}/>
          <Chart.Tooltip cursor={{ fill: "var(--color-bg-weak-50)" }} content={({ active, payload }) => {
            const f = payload?.[0]?.payload as (typeof filas)[number] | undefined;
            return active && f ? <div className="asis-tooltip"><span className="text-text-sub-600 capitalize">{etiqueta(f.periodo)}{f.parcial ? " · parcial" : ""}</span><strong className="tabular-nums">{f.energia == null ? "Sin dato" : `${num(f.energia, 2)} kWh`}</strong></div> : null;
          }}/>
          <Bar dataKey="energia" name="e" radius={[4, 4, 0, 0]} isAnimationActive={animar} animationDuration={700}>
            {filas.map(f => <Cell key={f.periodo} fill="var(--color-e)" fillOpacity={f.parcial ? 0.45 : 1}/>)}
          </Bar>
        </BarChart>
      </Chart.Container>
    </div>}
  </Tarjeta>;
}

/* ---------- Comparación ---------- */

function Comparacion({ r, consultada }: { r: Obj; consultada?: string }) {
  const a = obj(r.period_a), b = obj(r.period_b), unidad = String(r.unit ?? "");
  const va = esNum(a.value) ? a.value : null, vb = esNum(b.value) ? b.value : null;
  const la = etiquetaPeriodo(String(a.start), String(a.end_exclusive), consultada), lb = etiquetaPeriodo(String(b.start), String(b.end_exclusive), consultada);
  const max = Math.max(Math.abs(va ?? 0), Math.abs(vb ?? 0)) || 1;
  const variable = String(r.variable ?? "");
  const medida = variable === "energy" ? "total" : "media";
  const dif = va != null && vb != null ? va - vb : null;
  const pct = dif != null && vb ? dif / Math.abs(vb) * 100 : null;
  const barra = (etiqueta: string, valor: number | null, color: string) => <div className="space-y-1">
    <div className="flex items-baseline justify-between gap-3 text-paragraph-sm"><span className="text-text-sub-600">{etiqueta}</span><span className="text-label-md tabular-nums text-text-strong-950">{valor == null ? "Sin dato" : `${num(valor, 2)} ${unidad}`}</span></div>
    <div className="asis-barra"><span style={{ width: `${valor == null ? 0 : Math.max(2, Math.abs(valor) / max * 100)}%`, background: color }}/></div>
  </div>;
  return <Tarjeta titulo={`${nombreVariable(variable)} · ${medida}`}
    extra={dif != null ? <span className={`asis-chip ${dif === 0 ? "" : dif > 0 ? "asis-chip-sube" : "asis-chip-baja"}`}>{dif > 0 ? "▲" : dif < 0 ? "▼" : "="} {num(Math.abs(dif), 2)} {unidad}{pct != null && Number.isFinite(pct) ? ` · ${num(Math.abs(pct), 1)} %` : ""}</span> : undefined}
    detalle={dif == null ? "Falta el dato de uno de los periodos." : `${la} frente a ${lb}: ${dif === 0 ? "igual" : `${num(Math.abs(dif), 2)} ${unidad} ${dif > 0 ? "más" : "menos"}`}.`}>
    <div className="space-y-3">{barra(la, va, "var(--color-chart-1)")}{barra(lb, vb, "var(--color-chart-2)")}</div>
  </Tarjeta>;
}

/* ---------- Factura estimada ---------- */

const pesos = (v: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(v);
const fechaLarga = (iso: string) => new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));

/** Estimación de la próxima factura con su rango, lo que no incluye y sus supuestos. */
function Factura({ r }: { r: Obj }) {
  if (r.available === false) return <p className="asis-nota">Factura sin estimar: {String(r.reason ?? "faltan datos")}</p>;
  const periodo = obj(r.periodo), consumo = obj(r.consumo), valor = obj(r.valor);
  const rango = Array.isArray(valor.rango_total) && valor.rango_total.every(esNum) ? valor.rango_total as number[] : null;
  const rangoKwh = Array.isArray(consumo.rango_kwh) && consumo.rango_kwh.every(esNum) ? consumo.rango_kwh as number[] : null;
  const fuera = (Array.isArray(r.no_incluidos) ? r.no_incluidos : []).map(obj);
  const lectura = typeof periodo.lectura === "string" ? fechaLarga(periodo.lectura) : "";
  return <Tarjeta titulo={`Próxima factura estimada · ${esNum(valor.total) ? pesos(valor.total) : "Sin dato"}`}
    detalle={`${typeof periodo.desde === "string" ? fechaLarga(periodo.desde) : ""} – ${lectura}${periodo.fecha_lectura_supuesta ? " (lectura supuesta)" : ""} · estimación de UN-SUA, no lo que cobrará EBSA`}>
    <div className="grid grid-cols-2 gap-2">
      <Cifra etiqueta={rangoKwh ? `Consumo · ${num(rangoKwh[0], 0)}–${num(rangoKwh[1], 0)} kWh` : "Consumo proyectado"} valor={esNum(consumo.proyectado_kwh) ? consumo.proyectado_kwh : null} unidad="kWh"/>
      <Cifra etiqueta="Por día" valor={esNum(consumo.kwh_dia) ? consumo.kwh_dia : null} unidad="kWh"/>
    </div>
    {rango && <p className="text-paragraph-sm tabular-nums">Entre {pesos(rango[0])} y {pesos(rango[1])}.</p>}
    {fuera.length > 0 && <p className="text-paragraph-xs text-text-sub-600">No incluye {fuera.map(c => `${String(c.concepto)} (${esNum(c.valor_ultima_factura) ? pesos(c.valor_ultima_factura) : "sin valor"} en la última factura)`).join(", ")}{esNum(r.total_si_se_repiten) ? `; si se repitiera: ${pesos(r.total_si_se_repiten)}` : ""}.</p>}
  </Tarjeta>;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1] ?? m.slice(5, 7)} ${m.slice(0, 4)}`;
const tarifa = (v: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/** Facturas de EBSA registradas: consumo, tarifa y total por mes. */
function Facturas({ r }: { r: Obj }) {
  if (r.available === false) return <p className="asis-nota">{String(r.reason ?? "No hay facturas registradas.")}</p>;
  const filas = (Array.isArray(r.facturas) ? r.facturas : []).map(obj);
  const resumen = obj(r.resumen);
  const faltan = (Array.isArray(r.meses_faltantes_en_el_rango) ? r.meses_faltantes_en_el_rango : []).map(String);
  return <Tarjeta titulo={`${filas.length} ${filas.length === 1 ? "factura" : "facturas"} de EBSA${esNum(resumen.total_pagado) ? ` · ${pesos(resumen.total_pagado)} en total` : ""}`}
    detalle={`Registradas a mano en Facturas${faltan.length ? ` · sin registrar: ${faltan.map(nombreMes).join(", ")}` : ""}`}>
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-paragraph-sm tabular-nums">
        <thead><tr className="text-left text-paragraph-xs text-text-sub-600"><th className="py-1 pr-3 font-normal">Mes</th><th className="py-1 pr-3 text-right font-normal">Consumo</th><th className="py-1 pr-3 text-right font-normal">Tarifa</th><th className="py-1 text-right font-normal">Total</th></tr></thead>
        <tbody>{filas.slice(-12).map(f => <tr key={String(f.mes)} className="border-t border-stroke-soft-200">
          <td className="py-1 pr-3">{nombreMes(String(f.mes))}</td>
          <td className="py-1 pr-3 text-right">{esNum(f.consumo_kwh) ? `${num(f.consumo_kwh, 0)} kWh` : "Sin dato"}</td>
          <td className="py-1 pr-3 text-right">{esNum(f.tarifa_kwh) ? tarifa(f.tarifa_kwh) : "Sin dato"}</td>
          <td className="py-1 text-right">{esNum(f.total_pagar) ? pesos(f.total_pagar) : "Sin dato"}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </Tarjeta>;
}

const fechaHoraCorta = (iso: string) => `${fechaLarga(fechaDe(iso))} · ${horaDe(iso)}`;

/** Lecturas físicas del medidor: cuánto marcó y cuánto avanzó desde la anterior. */
function Lecturas({ r }: { r: Obj }) {
  if (r.available === false) return <p className="asis-nota">{String(r.reason ?? "No hay lecturas registradas.")}</p>;
  const filas = (Array.isArray(r.lecturas) ? r.lecturas : []).map(obj);
  const ultima = filas.at(-1);
  const estimada = obj(r.lectura_estimada_ahora);
  return <Tarjeta titulo={`${filas.length} ${filas.length === 1 ? "lectura" : "lecturas"} del medidor${ultima && esNum(ultima.lectura_kwh) ? ` · última ${num(ultima.lectura_kwh)} kWh` : ""}`}
    detalle={`Registradas a mano en Medidor › Lecturas${esNum(estimada.lectura_kwh) ? ` · estimada ahora con el SEC-C: ${num(estimada.lectura_kwh)} kWh` : ""}`}>
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-paragraph-sm tabular-nums">
        <thead><tr className="text-left text-paragraph-xs text-text-sub-600"><th className="py-1 pr-3 font-normal">Fecha</th><th className="py-1 pr-3 text-right font-normal">Lectura kWh</th><th className="py-1 pr-3 text-right font-normal">Avance kWh</th><th className="py-1 text-right font-normal">kWh/día</th></tr></thead>
        <tbody>{filas.slice(-12).map(l => {
          const d = obj(l.desde_la_anterior);
          return <tr key={String(l.fecha)} className="border-t border-stroke-soft-200">
            <td className="py-1 pr-3">{fechaHoraCorta(String(l.fecha))}</td>
            <td className="py-1 pr-3 text-right">{esNum(l.lectura_kwh) ? num(l.lectura_kwh) : "Sin dato"}</td>
            <td className="py-1 pr-3 text-right">{esNum(d.avance_kwh) ? num(d.avance_kwh) : "—"}</td>
            <td className="py-1 text-right">{esNum(d.avance_kwh_dia) ? num(d.avance_kwh_dia) : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </Tarjeta>;
}

/** Energía consumida por la casa (SEC-C): barras por día, por día de la semana o por hora. */
function Consumo({ r, animar }: { r: Obj; animar: boolean }) {
  if (r.available === false) return <p className="asis-nota">{String(r.reason ?? "No hay datos del vatímetro.")}</p>;
  const g = String(r.grouping);
  type Fila = { k: string; casa: number | null; red: number | null; n?: number; motivo?: string };
  const val = (v: unknown) => esNum(v) ? v : null;
  const filas: Fila[] = g === "weekday" ? (Array.isArray(r.por_dia_semana) ? r.por_dia_semana : []).map(obj).map(f => ({ k: String(f.dia_semana), casa: val(f.demanda_promedio_kwh), red: val(f.importado_promedio_kwh), n: Number(f.dias_usados) }))
    : g === "hour" ? (Array.isArray(r.por_hora) ? r.por_hora : []).map(obj).map(f => ({ k: String(f.hora), casa: val(f.demanda_promedio_kwh), red: val(f.importado_promedio_kwh), n: Number(f.horas_usadas) }))
    : (Array.isArray(r.dias) ? r.dias : []).map(obj).map(f => ({ k: String(f.fecha), casa: f.excluido ? null : val(f.demanda_kwh), red: f.excluido ? null : val(f.importado_kwh), motivo: f.excluido ? String(f.excluido) : undefined }));
  const etiqueta = (k: string) => g === "weekday" ? k.slice(0, 3) : g === "hour" ? k.slice(0, 2) : diaSemana.format(new Date(`${k}T12:00:00Z`));
  const titulo = g === "weekday" ? "Consumo promedio por día de la semana" : g === "hour" ? "Consumo promedio por hora del día" : "Consumo por día";
  const unidad = g === "hour" ? "kWh por hora" : "kWh";
  const excluidos = Array.isArray(r.dias_excluidos) ? r.dias_excluidos.length : 0;
  const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const titular = (k: string) => g === "hour" ? `${k} a ${String((Number(k.slice(0, 2)) + 1) % 24).padStart(2, "0")}:00` : mayuscula(g === "weekday" ? k : etiqueta(k));
  const cuenta = (f: Fila) => f.n == null ? "" : ` · ${f.n} ${f.n === 1 ? "día" : "días"}`;
  const series = [{ key: "casa", label: "Consumo de la casa", color: "var(--color-chart-1)" }, { key: "red", label: "Tomado de la red", color: "var(--color-chart-2)" }] as const;
  const texto = (v: number | null, f: Fila) => v == null ? (f.motivo ?? "Sin dato") : `${num(v, 2)} ${unidad}`;
  return <Tarjeta titulo={titulo}
    extra={esNum(r.promedio_diario_demanda_kwh) ? <span className="text-title-h6 tabular-nums text-text-strong-950">{num(r.promedio_diario_demanda_kwh)}<span className="ml-1 text-paragraph-sm text-text-sub-600">kWh/día</span></span> : undefined}
    detalle={`Vatímetro SEC-C · ${fechaLarga(String(r.desde))} a ${fechaLarga(String(r.hasta))} · ${r.dias_completos} días completos${excluidos ? ` · ${excluidos} sin datos suficientes` : ""}`}>
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-paragraph-xs text-text-sub-600" aria-hidden="true">
      {series.map(s => <li key={s.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color }}/>{s.label}</li>)}
    </ul>
    <div role="img" aria-label={filas.map(f => `${f.k}: consumo de la casa ${texto(f.casa, f)}, tomado de la red ${texto(f.red, f)}`).join("; ")}>
      <Chart.Container config={{ casa: { label: series[0].label, color: series[0].color }, red: { label: series[1].label, color: series[1].color } }} className="aspect-auto h-44 w-full sm:h-52">
        <BarChart data={filas} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="18%" barGap={2}>
          <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
          <XAxis dataKey="k" tickFormatter={etiqueta} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8}/>
          <YAxis width={40} tickFormatter={v => num(Number(v), g === "hour" ? 1 : 0)} tickLine={false} axisLine={false}/>
          <Chart.Tooltip cursor={{ fill: "var(--color-bg-weak-50)" }} content={({ active, payload }) => {
            const f = payload?.[0]?.payload as Fila | undefined;
            return active && f ? <div className="asis-tooltip"><span className="text-text-sub-600">{titular(f.k)}{cuenta(f)}</span>
              {series.map(s => <span key={s.key} className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: s.color }}/>{s.label}: <strong className="tabular-nums">{texto(f[s.key], f)}</strong></span>)}
            </div> : null;
          }}/>
          {series.map(s => <Bar key={s.key} dataKey={s.key} name={s.key} radius={[4, 4, 0, 0]} fill={`var(--color-${s.key})`} isAnimationActive={animar} animationDuration={700}/>)}
        </BarChart>
      </Chart.Container>
    </div>
  </Tarjeta>;
}

/* ---------- Gráfica a la medida ---------- */

const COLORES = ["var(--color-chart-1)", "var(--color-chart-2)", "var(--color-chart-3)", "var(--color-chart-4)"];
const NOMBRES_FUENTE: Record<string, string> = {
  get_bills: "Facturas de EBSA registradas", get_meter_readings: "Lecturas del medidor", get_consumption: "Vatímetro SEC-C",
  get_history: "Inversor SAJ o vatímetro SEC-C", get_energy: "Contador diario del inversor SAJ", get_anomalies: "Detector de anomalías",
  estimate_bill: "Estimación de UN-SUA", get_current_status: "Lectura actual",
};

/** Etiqueta del eje x según lo que traiga el campo: hora unix, fecha, mes o texto. */
function formatoX(valores: unknown[]): (v: unknown) => string {
  const nums = valores.filter(esNum);
  if (nums.length && nums.every(v => v > 1e9)) {
    const largo = Math.max(...nums) - Math.min(...nums) > 86400;
    return v => esNum(v) ? (largo ? `${diaCorto.format(new Date(v * 1000))} ${hora.format(new Date(v * 1000))}` : hora.format(new Date(v * 1000))) : String(v ?? "");
  }
  return v => {
    const t = String(v ?? "");
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) return fechaHoraCorta(t);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return fechaLarga(t);
    if (/^\d{4}-\d{2}$/.test(t)) return nombreMes(t);
    return t;
  };
}

/** Meses o días seguidos: los que faltan entran vacíos, para que el eje no junte periodos lejanos. */
function conHuecos(datos: Obj[]): Obj[] {
  const xs = datos.map(d => String(d.x));
  const mes = xs.every(x => /^\d{4}-\d{2}$/.test(x)), dia = xs.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x));
  if (!(mes || dia) || datos.length < 2 || [...xs].sort().join() !== xs.join()) return datos;
  const por = new Map(datos.map(d => [String(d.x), d]));
  const out: Obj[] = [];
  const d = new Date(`${mes ? `${xs[0]}-01` : xs[0]}T12:00:00Z`);
  while (out.length < 400) {
    const k = d.toISOString().slice(0, mes ? 7 : 10);
    out.push(por.get(k) ?? { x: k });
    if (k >= xs.at(-1)!) break;
    if (mes) d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function GraficaLibre({ r, animar }: { r: Obj; animar: boolean }) {
  const series = (Array.isArray(r.series) ? r.series : []).map(obj).map((s, i) => ({ clave: String(s.clave), nombre: String(s.nombre ?? s.campo), color: COLORES[i % COLORES.length] }));
  const datos = conHuecos((Array.isArray(r.datos) ? r.datos : []).map(obj));
  const fx = formatoX(datos.map(d => d.x));
  const unidad = r.unidad ? ` ${String(r.unidad)}` : "";
  const linea = r.tipo === "line";
  const conDato = datos.filter(d => series.some(s => esNum(d[s.clave]))).length;
  const valor = (v: unknown) => esNum(v) ? `${num(v, 2)}${unidad}` : "Sin dato";
  const config = Object.fromEntries(series.map(s => [s.clave, { label: s.nombre, color: s.color }]));
  const comunes = { data: datos, margin: { top: 8, right: 8, left: 0, bottom: 0 } };
  const ejes = <>
    <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
    <XAxis dataKey="x" tickFormatter={fx} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16}/>
    <YAxis width={48} domain={linea ? ["auto", "auto"] : [0, "auto"]} tickFormatter={v => num(Number(v), 1)} tickLine={false} axisLine={false}/>
    <Chart.Tooltip cursor={linea ? { stroke: "var(--color-stroke-sub-300)" } : { fill: "var(--color-bg-weak-50)" }} content={({ active, payload }) => {
      const d = payload?.[0]?.payload as Obj | undefined;
      return active && d ? <div className="asis-tooltip"><span className="text-text-sub-600">{fx(d.x)}</span>
        {series.map(s => <span key={s.clave} className="flex items-center gap-1.5">{series.length > 1 && <span className="size-2 rounded-sm" style={{ background: s.color }}/>}{series.length > 1 ? `${s.nombre}: ` : ""}<strong className="tabular-nums">{valor(d[s.clave])}</strong></span>)}
      </div> : null;
    }}/>
  </>;
  return <Tarjeta titulo={String(r.titulo || series.map(s => s.nombre).join(" y "))}
    detalle={`${NOMBRES_FUENTE[String(r.fuente)] ?? String(r.fuente)} · ${conDato} ${conDato === 1 ? "punto" : "puntos"}${r.recortada ? " (recortada)" : ""}`}>
    {series.length > 1 && <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-paragraph-xs text-text-sub-600" aria-hidden="true">
      {series.map(s => <li key={s.clave} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color }}/>{s.nombre}</li>)}
    </ul>}
    <div role="img" aria-label={datos.slice(0, 60).map(d => `${fx(d.x)}: ${series.map(s => `${series.length > 1 ? `${s.nombre} ` : ""}${valor(d[s.clave])}`).join(", ")}`).join("; ")}>
      <Chart.Container config={config} className="aspect-auto h-44 w-full sm:h-52">
        {linea
          ? <LineChart {...comunes}>{ejes}{series.map(s => <Line key={s.clave} dataKey={s.clave} type="linear" stroke={s.color} strokeWidth={2} dot={datos.length <= 40 ? { r: 4, strokeWidth: 2, fill: "var(--color-bg-white-0)" } : false} connectNulls={false} isAnimationActive={animar} animationDuration={700}/>)}</LineChart>
          : <BarChart {...comunes} barCategoryGap="18%" barGap={2}>{ejes}{series.map(s => <Bar key={s.clave} dataKey={s.clave} radius={[4, 4, 0, 0]} fill={s.color} isAnimationActive={animar} animationDuration={700}/>)}</BarChart>}
      </Chart.Container>
    </div>
  </Tarjeta>;
}

/* ---------- Alertas ---------- */

const SEVERIDADES: Record<string, { label: string; color: "red" | "orange" | "gray" }> = {
  alerta: { label: "Alerta", color: "red" }, aviso: { label: "Aviso", color: "orange" }, informativo: { label: "Informativo", color: "gray" },
  // Ids anteriores, por si la conversación guardada trae resultados viejos.
  alert: { label: "Alerta", color: "red" }, warning: { label: "Aviso", color: "orange" }, info: { label: "Informativo", color: "gray" },
};

/** Hallazgos del detector de anomalías: los tres más recientes y qué revisiones no se evaluaron. */
function Alertas({ r }: { r: Obj }) {
  if (r.available === false) return <p className="asis-nota">Alertas sin evaluar: {String(r.reason ?? "sin lecturas")}.</p>;
  const eventos = (Array.isArray(r.events) ? r.events : []).map(obj);
  const total = esNum(r.count) ? r.count : eventos.length;
  const sinEvaluar = (Array.isArray(r.rules) ? r.rules : []).map(obj).filter(x => x.estado === "sin evaluar" || x.estado === "sin_evaluar").map(x => String(x.nombre));
  return <Tarjeta titulo={total ? `${total} ${total === 1 ? "hallazgo" : "hallazgos"} en el periodo` : "Sin hallazgos en el periodo"}
    detalle={`Detector de UN-SUA · reglas con base citada, no diagnósticos${sinEvaluar.length ? ` · sin evaluar: ${sinEvaluar.join(", ").toLowerCase()}` : ""}`}>
    {eventos.length > 0 && <ul className="space-y-2">{eventos.slice(0, 3).map((e, i) => {
      const s = SEVERIDADES[String(e.severidad)] ?? SEVERIDADES.informativo;
      const inicio = typeof e.inicio_iso === "string" ? new Date(e.inicio_iso) : null;
      return <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-paragraph-sm">
        <Badge.Root size="small" color={s.color}>{s.label}</Badge.Root>
        <span className="text-label-sm">{String(e.titulo)}</span>
        {inicio && <span className="text-text-sub-600 tabular-nums">{diaCorto.format(inicio)} · {hora.format(inicio)}</span>}
      </li>;
    })}</ul>}
    {total > 3 && <p className="text-paragraph-xs text-text-sub-600">Y {total - 3} más en Inversor › Alertas.</p>}
  </Tarjeta>;
}

const GRAFICAS: Record<string, string> = {
  make_chart: "Gráfica",
  get_consumption: "Consumo",
  get_anomalies: "Alertas",
  estimate_bill: "Factura estimada",
  get_bills: "Facturas por mes",
  get_meter_readings: "Lecturas del medidor",
  get_energy: "Energía por día",
  get_history: "En el tiempo",
  compare_periods: "Comparación",
  get_current_status: "Lectura actual",
};

/** Qué gráfica se puede ofrecer para esta respuesta, o null si no hay ninguna. */
export function ofertaGrafica(herramientas: Herramienta[]): string | null {
  const utiles = herramientas.filter(h => h.name in GRAFICAS && !("error" in obj(h.result)));
  if (!utiles.length) return null;
  const h = utiles.find(u => u.name === "make_chart") ?? utiles.find(u => u.name !== "get_current_status") ?? utiles[0];
  if (h.name === "make_chart") return String(obj(h.result).titulo || "Gráfica");
  if (h.name === "get_history") return `${nombreVariable(String(h.arguments?.variable ?? "power_w"))} en el tiempo`;
  if (h.name === "get_consumption") { const g = String(obj(h.result).grouping); return g === "hour" ? "Consumo por hora" : g === "weekday" ? "Consumo por día de la semana" : "Consumo por día"; }
  return GRAFICAS[h.name];
}

/** Una pieza visual por herramienta útil; el resto queda solo en «Ver datos». */
export default function Evidencia({ herramientas, consultada, animar }: { herramientas: Herramienta[]; consultada?: string; animar: boolean }) {
  // Si el asistente armó una gráfica a la medida con una consulta, esa reemplaza la tarjeta de la consulta.
  const reemplazadas = new Set(herramientas.filter(h => h.name === "make_chart" && !("error" in obj(h.result))).map(h => String(obj(h.result).fuente)));
  const piezas = herramientas.flatMap((h, i) => {
    const r = obj(h.result);
    if ("error" in r || reemplazadas.has(h.name)) return [];
    switch (h.name) {
      case "get_current_status": return [<Estado key={i} r={r} consultada={consultada}/>];
      case "get_history": return [<Historico key={i} r={r} animar={animar}/>];
      case "get_energy": return [<Energia key={i} r={r} animar={animar}/>];
      case "compare_periods": return [<Comparacion key={i} r={r} consultada={consultada}/>];
      case "get_anomalies": return [<Alertas key={i} r={r}/>];
      case "estimate_bill": return [<Factura key={i} r={r}/>];
      case "get_bills": return [<Facturas key={i} r={r}/>];
      case "get_meter_readings": return [<Lecturas key={i} r={r}/>];
      case "get_consumption": return [<Consumo key={i} r={r} animar={animar}/>];
      case "make_chart": return [<GraficaLibre key={i} r={r} animar={animar}/>];
      default: return [];
    }
  });
  return piezas.length ? <div className="space-y-3">{piezas}</div> : null;
}
