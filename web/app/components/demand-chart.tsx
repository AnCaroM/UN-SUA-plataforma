"use client";

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { Button, Badge } from "@/ui";
import { RiDownloadLine } from "@remixicon/react";
import { timestamp } from "./format";
import type { MeasurementField } from "./measurement-table";
import type { ChartPoint } from "./history-chart";
import Section, { Nota } from "./section";

const HistoryChart = dynamic(() => import("./history-chart"), { ssr: false, loading: () => <p className="py-12 text-paragraph-sm">Cargando gráfica…</p> });
const precise = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 3 });
const curves = [
  {key:"demand_power_w", label:"Demanda", what:"Lo que consume la casa", color:"var(--color-flow-demand)", dash:undefined,width:3.5, slot:3},
  {key:"generation_power_w", label:"Generación", what:"Lo que entregan los paneles", color:"var(--color-flow-generation)", dash:undefined,width:3, slot:1},
  {key:"import_power_w", label:"Importación", what:"Lo que se toma de la red", color:"var(--color-flow-import)", dash:"8 3", slot:0},
  {key:"export_power_w", label:"Exportación", what:"Lo que se entrega a la red", color:"var(--color-flow-export)", dash:"2 4", slot:2},
] as const;
export type DemandData = {
  catalog: MeasurementField[]; variable: string; unavailable: {label:string;reason:string}[];
  state: "active" | "error" | "stopped" | "no_attempts";
  latest: {timestamp:number;receivedAt:number;values:Record<string,number>} | null;
  lastAttempt: {timestamp:number;ok:boolean;error:string|null} | null;
  sampleCount:number;
  bucketSeconds:number;
  series:Record<string,ChartPoint[]>;
};
export default function DemandChart({data, rangeKey, download, rangeLabel, period}: {data:DemandData;rangeKey:string;download:string;rangeLabel:string;period:ReactNode}) {
  const current = data.state === "active";
  return <Section title="Demanda del hogar"
    actions={<Button.Root variant="basic" size="small" onClick={() => window.location.assign(download)}><Button.Icon as={RiDownloadLine}/>CSV</Button.Root>}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><Badge.Root size="small" color={current ? "green" : "gray"}><Badge.Dot/>{current ? "Vatímetro conectado" : data.state === "error" ? "Vatímetro sin lectura válida" : data.state === "stopped" ? "Captura del vatímetro detenida" : "Esperando al vatímetro"}</Badge.Root>{data.latest && <span className="text-paragraph-sm text-text-sub-600">{current ? "Ahora" : "Último valor guardado"} · {timestamp.format(new Date(data.latest.timestamp*1000))} · Bogotá</span>}</div>
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">{curves.map(c => <div key={c.key} className="unsua-dato">
        <dt className="flex items-center gap-2 text-label-sm"><svg width="20" height="6" aria-hidden="true" className="shrink-0"><line x1="0" x2="20" y1="3" y2="3" stroke={c.color} strokeWidth="3" strokeDasharray={c.dash}/></svg>{c.label}</dt>
        <dd className="text-title-h6 tabular-nums sm:text-title-h5">{data.latest?.values[c.key] == null ? "Sin dato" : `${precise.format(data.latest.values[c.key]/1000)} kW`}</dd>
      </div>)}</dl>
    </div>
    <div className="space-y-4 border-t border-stroke-soft-200 pt-6">
      {period}
      <p className="text-paragraph-sm text-text-sub-600">{rangeLabel} · Bogotá · Potencia en kW</p>
      <HistoryChart key={rangeKey} zoomable title="Demanda del hogar" timezone="America/Bogota" series={curves.map(c => ({...c,unit:"kW",points:(data.series[c.key] ?? []).map(p => ({time:p.time,value:p.value == null ? null : p.value/1000}))}))}/>
      {!data.sampleCount && <p className="text-paragraph-sm text-text-sub-600">Todavía no hay lecturas del vatímetro en este periodo. El histórico comienza cuando se activa su captura.</p>}
    </div>
    <Nota title="Cómo se calcula">
      <p>Demanda = generación + importación − exportación. Es el intercambio neto de las tres fases.</p>
      <p>Las cuatro curvas usan la misma lectura del SEC-C (el vatímetro y la generación que comunica), consultada cada minuto, incluso de noche. Cada punto es la media de {data.bucketSeconds} s. Las curvas coinciden cuando tienen el mismo valor y los periodos sin lecturas quedan vacíos. El CSV conserva cada muestra en W.</p>
      <p>El detalle del inversor conserva sus propias lecturas e identifica cuándo deja de responder.</p>
      {data.lastAttempt?.error && <p className="break-words">Última lectura del vatímetro: {data.lastAttempt.error}</p>}
    </Nota>
  </Section>;
}
