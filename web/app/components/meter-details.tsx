"use client";
import type { ReactNode } from "react";
import { Button } from "@/ui";
import { RiDownloadLine } from "@remixicon/react";
import type { CompareItem } from "./compare-picker";
import MeasurementTable from "./measurement-table";
import type { DemandData } from "./demand-chart";
import HistorySection from "./history-section";
import Section, { Nota } from "./section";
import { timestamp } from "./format";

/** Vatímetro: su histórico arriba y, debajo, el último valor de cada medición. */
export default function MeterDetails({data,variable,onVariable,compare,onCompare,rangeKey,rangeLabel,download,period}: {data:DemandData;variable:string;onVariable:(key:string)=>void;compare:CompareItem[];onCompare:(next:CompareItem[])=>void;rangeKey:string;rangeLabel:string;download:string;period:ReactNode}) {
  const current = data.state === "active";
  return <>
    <HistorySection id="vatimetro-historico" title="Histórico del vatímetro"
      options={data.catalog} variable={variable} loaded={data.series[variable] ? variable : data.variable} onVariable={onVariable} compare={compare} onCompare={onCompare}
      points={key => data.series[key] ?? []} chartKey={`${variable}-${rangeKey}`} period={period}
      actions={<Button.Root size="small" variant="basic" onClick={()=>window.location.assign(download)}><Button.Icon as={RiDownloadLine}/>CSV</Button.Root>}
      empty={!data.sampleCount && <p className="text-paragraph-sm text-text-sub-600">Todavía no hay lecturas del vatímetro en este periodo.</p>}
      note={<><p>{rangeLabel} · Bogotá. Cada punto es la media de {data.bucketSeconds} s. Los huecos indican lecturas faltantes o no válidas.</p><p>Las mediciones con otra unidad se dibujan en su propia gráfica, con el mismo eje de tiempo.</p></>}/>
    <Section title="Mediciones del vatímetro">
      <p className="text-paragraph-sm text-text-sub-600">{data.latest ? `${current ? "Ahora" : "Último valor"} · ${timestamp.format(new Date(data.latest.timestamp*1000))}` : "Todavía no hay lecturas del vatímetro."}</p>
      <MeasurementTable id="meter-search" catalog={data.catalog} values={data.latest?.values} selected={variable} onSelect={onVariable}/>
      <Nota title="Mediciones todavía no disponibles">{data.unavailable.map(f=><p key={f.label}><strong className="font-medium text-text-strong-950">{f.label}:</strong> {f.reason}</p>)}<p>Los registros originales recibidos se conservan para futuras validaciones. No se presentan ceros sin confirmar su significado.</p></Nota>
    </Section>
  </>;
}
