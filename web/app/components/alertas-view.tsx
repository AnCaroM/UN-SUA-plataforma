"use client";
import { useEffect, useState } from "react";
import { Alert, Badge, Button } from "@/ui";
import { RiCheckboxCircleLine, RiErrorWarningLine, RiInformationLine, RiLineChartLine, RiRefreshLine } from "@remixicon/react";
import Section, { Nota } from "./section";

// Detector de anomalías (`unsua/anomalias.py`, reglas en docs/anomalias.md).
export type Severidad = "info" | "warning" | "alert";
export type Evento = {
  id: string; regla: string; severidad: Severidad; titulo: string; detalle: string; inicio: number; fin: number; minutos: number;
  en_curso: boolean; fuente: "inversor" | "vatimetro" | "captura" | "satelite"; base: string; variable: string | null; referencia: string | null;
  episodios?: { inicio: number; fin: number; minutos: number; fases: Record<string, number> }[];
};
type Regla = { id: string; nombre: string; base: string; criterio: string; referencia: string | null; estado: "evaluada" | "sin_evaluar"; motivo: string | null };
export type Resultado = { available: boolean; reason?: string; count: number; counts: Record<Severidad, number>; events: Evento[]; reglas: Regla[]; truncated?: boolean };

export const SEVERIDAD: Record<Severidad, { label: string; plural: string; color: "red" | "orange" | "gray"; icon: typeof RiErrorWarningLine }> = {
  alert: { label: "Alerta", plural: "alertas", color: "red", icon: RiErrorWarningLine },
  warning: { label: "Aviso", plural: "avisos", color: "orange", icon: RiErrorWarningLine },
  info: { label: "Informativo", plural: "informativos", color: "gray", icon: RiInformationLine },
};
const ORDEN: Severidad[] = ["alert", "warning", "info"];
const ZONA = "America/Bogota";
const dia = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, weekday: "long", day: "numeric", month: "long" });
const hora = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false });
const corta = new Intl.DateTimeFormat("es-CO", { timeZone: ZONA, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const titulo = (t: number) => { const s = dia.format(t * 1000); return s.charAt(0).toUpperCase() + s.slice(1); };
const fecha = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date(t * 1000));

function duracion(min: number) {
  if (min < 60) return `${Math.max(1, min)} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), r = h % 24;
  return r ? `${d} d ${r} h` : `${d} d`;
}

function cuando(e: Evento) {
  const mismoDia = fecha(e.inicio) === fecha(e.fin - 1);
  if (e.regla === "produccion_dia") return "Todo el día";
  if (e.regla === "tension_red" && e.episodios && e.episodios.length > 1) return `Entre ${hora.format(e.inicio * 1000)} y ${hora.format(e.fin * 1000)} · ${duracion(e.minutos)} en total`;
  const fin = e.en_curso ? "ahora" : mismoDia ? hora.format(e.fin * 1000) : corta.format(e.fin * 1000);
  return `${hora.format(e.inicio * 1000)} – ${fin} · ${duracion(e.minutos)}`;
}

export function InsigniaSeveridad({ severidad }: { severidad: Severidad }) {
  const s = SEVERIDAD[severidad];
  return <Badge.Root size="small" color={s.color}><Badge.Icon as={s.icon}/>{s.label}</Badge.Root>;
}

/** Hook compartido: anomalías de los últimos `dias` días. */
export function useAnomalias(dias: number, revision = 0) {
  const [data, setData] = useState<Resultado | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const end = Math.floor(Date.now() / 1000);
    fetch(`/api/saj/anomalias?start=${end - dias * 86400}&end=${end}`, { cache: "no-store", signal: abort.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "No se pudieron revisar las anomalías"); setData(j); setError(""); })
      .catch(err => { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Error de consulta"); });
    return () => abort.abort();
  }, [dias, revision]);
  return { data, error };
}

export default function AlertasView({ onVer }: { onVer: (e: Evento) => void }) {
  const [dias, setDias] = useState(7);
  const [minimo, setMinimo] = useState<Severidad>("info");
  const [revision, setRevision] = useState(0);
  const { data, error } = useAnomalias(dias, revision);
  const visibles = data?.events.filter(e => ORDEN.indexOf(e.severidad) <= ORDEN.indexOf(minimo)) ?? [];
  const porDia = new Map<string, Evento[]>();
  for (const e of visibles) porDia.set(fecha(e.inicio), [...(porDia.get(fecha(e.inicio)) ?? []), e]);
  const sinEvaluar = data?.reglas.filter(r => r.estado !== "evaluada") ?? [];
  const usaSatelite = data?.reglas.some(r => r.id === "produccion_dia" && r.estado === "evaluada");

  return <Section title="Alertas" lead="Lo que el detector encontró en las lecturas guardadas. Son avisos para revisar, no diagnósticos."
    actions={<Button.Root size="small" variant="basic" onClick={() => setRevision(r => r + 1)} aria-label="Revisar de nuevo" title="Revisar de nuevo"><Button.Icon as={RiRefreshLine}/><span className="hidden sm:inline">Revisar</span></Button.Root>}>
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div role="group" aria-label="Periodo" className="flex flex-wrap gap-2">
        {[7, 30].map(d => <button key={d} type="button" className="unsua-periodo px-3" aria-pressed={dias === d} onClick={() => setDias(d)}>Últimos {d} días</button>)}
      </div>
      <div role="group" aria-label="Qué mostrar" className="flex flex-wrap gap-2">
        {([["info", "Todo"], ["warning", "Avisos y alertas"], ["alert", "Solo alertas"]] as const).map(([s, l]) => <button key={s} type="button" className="unsua-periodo px-3" aria-pressed={minimo === s} onClick={() => setMinimo(s)}>{l}</button>)}
      </div>
    </div>

    {error && <Alert.Root status="error" role="alert"><Alert.Icon as={RiErrorWarningLine}/><p>{error}</p></Alert.Root>}
    {!data && !error && <p role="status" className="text-paragraph-sm text-text-sub-600">Revisando las lecturas…</p>}
    {data && !data.available && <p className="text-paragraph-md text-text-sub-600">{data.reason ?? "Todavía no hay lecturas guardadas."}</p>}

    {data?.available && <>
      <dl className="grid grid-cols-3 gap-3" aria-label="Resumen del periodo">
        {ORDEN.map(s => <div key={s} className="unsua-dato"><dt className="text-label-xs capitalize text-text-sub-600">{SEVERIDAD[s].plural}</dt><dd className="text-title-h6 tabular-nums">{data.counts[s]}</dd></div>)}
      </dl>

      {sinEvaluar.length > 0 && <Alert.Root status="information"><Alert.Icon as={RiInformationLine}/>
        <p>{sinEvaluar.length === 1 ? "1 revisión" : `${sinEvaluar.length} revisiones`} sin evaluar: {sinEvaluar.map(r => `${r.nombre.toLowerCase()} (${r.motivo?.replace(/\.$/, "").toLowerCase()})`).join("; ")}.</p>
      </Alert.Root>}

      {visibles.length === 0
        ? <p className="flex items-center gap-2 text-paragraph-md text-text-sub-600"><RiCheckboxCircleLine aria-hidden="true" className="size-5 text-success-base"/>{minimo === "info" ? `Sin hallazgos en los últimos ${dias} días en las revisiones evaluadas.` : "Nada con ese nivel en este periodo."}</p>
        : <div className="space-y-6">{[...porDia.entries()].map(([d, eventos]) => <section key={d} aria-label={titulo(eventos[0].inicio)} className="space-y-2">
          <h3 className="text-label-sm text-text-sub-600">{titulo(eventos[0].inicio)}</h3>
          <ul className="divide-y divide-stroke-soft-200 border-y border-stroke-soft-200">{eventos.map(e => <li key={e.id} className="space-y-2 py-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <InsigniaSeveridad severidad={e.severidad}/>
              <p className="text-label-md">{e.titulo}</p>
            </div>
            <p className="text-paragraph-xs tabular-nums text-text-sub-600">{cuando(e)} · Base: {e.base}</p>
            <p className="max-w-3xl text-paragraph-sm">{e.detalle}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {e.variable && (e.fuente === "inversor" || e.fuente === "vatimetro") && <Button.Root size="xsmall" variant="basic" onClick={() => onVer(e)}><Button.Icon as={RiLineChartLine}/>Ver en gráfica</Button.Root>}
              {e.episodios && e.episodios.length > 1 && <details className="text-paragraph-sm text-text-sub-600">
                <summary className="cursor-pointer">Ver los {e.episodios.length} momentos</summary>
                <ul className="mt-2 space-y-1 tabular-nums">{e.episodios.map(p => <li key={p.inicio}>{hora.format(p.inicio * 1000)} – {hora.format(p.fin * 1000)} · {duracion(p.minutos)} · {Object.entries(p.fases).map(([f, v]) => `${f} ${v.toLocaleString("es-CO", { maximumFractionDigits: 1 })} V`).join(", ")}</li>)}</ul>
              </details>}
              {e.referencia && <a className="text-paragraph-sm text-text-sub-600 underline underline-offset-2" href={e.referencia} target="_blank" rel="noreferrer">Referencia</a>}
            </div>
          </li>)}</ul>
        </section>)}</div>}
      {data.truncated && <p className="text-paragraph-sm text-text-sub-600">Se muestran los 300 hallazgos más recientes.</p>}

      <Nota title="Qué revisa el detector">
        <ul className="space-y-3">{data.reglas.map(r => <li key={r.id}>
          <p className="text-label-sm text-text-strong-950">{r.estado === "evaluada" ? "✓" : "○"} {r.nombre} <span className="text-paragraph-xs text-text-sub-600">· {r.estado === "evaluada" ? "evaluada" : "sin evaluar"} · base: {r.base}</span></p>
          <p>{r.criterio}{r.referencia && <> <a className="underline underline-offset-2" href={r.referencia} target="_blank" rel="noreferrer">Fuente</a>.</>}</p>
          {r.motivo && <p>{r.motivo}</p>}
        </li>)}</ul>
        <p>Los códigos del inversor se traducen con el protocolo Modbus oficial de SAJ; son códigos del equipo, no un diagnóstico eléctrico. Ninguna revisión controla los equipos.</p>
        {usaSatelite && <p>Radiación solar: <a className="underline underline-offset-2" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> (CC BY 4.0), satélite GOES-19. Solo se envían coordenadas aproximadas de la planta.</p>}
      </Nota>
    </>}
  </Section>;
}
