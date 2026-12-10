"use client";
import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import ComparePicker, { type CompareItem, type CompareOption } from "./compare-picker";
import type { ChartPoint } from "./history-chart";
import Section, { Nota } from "./section";

const HistoryChart = dynamic(() => import("./history-chart"), { ssr: false, loading: () => <p className="py-12 text-paragraph-sm">Cargando gráfica…</p> });

/**
 * Histórico de un equipo: una medición principal y hasta tres más, con el
 * periodo arriba. `loaded` es la medición que traen los datos recibidos; si
 * todavía no es la elegida, se avisa en vez de dibujar la curva anterior.
 */
export default function HistorySection({ id, title, lead, options, variable, loaded, onVariable, compare, onCompare, points, chartKey, period, actions, note, empty }: {
  id: string; title: string; lead?: string; options: CompareOption[]; variable: string; loaded: string; onVariable: (key: string) => void;
  compare: CompareItem[]; onCompare: (next: CompareItem[]) => void; points: (key: string) => ChartPoint[]; chartKey: string;
  period: ReactNode; actions?: ReactNode; note: ReactNode; empty?: ReactNode;
}) {
  const selected = options.find(option => option.key === variable);
  const groups = [...new Set(options.map(option => option.group ?? ""))];
  const series = (key: string, slot: number) => { const option = options.find(o => o.key === key); return { key, label: option?.label ?? key, unit: option?.unit ?? "", slot, points: points(key) }; };
  return <Section id={id} title={title} lead={lead} actions={actions}>
    {period}
    <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-2">
        <label htmlFor={`${id}-medicion`} className="block text-label-xs">Medición en la gráfica</label>
        <select id={`${id}-medicion`} value={variable} onChange={event => onVariable(event.target.value)} className="h-9 w-full cursor-pointer rounded-lg bg-bg-white-0 px-3 text-paragraph-sm text-text-strong-950 ring-1 ring-stroke-soft-200 hover:ring-stroke-sub-300">
          {groups.map(group => { const items = options.filter(o => (o.group ?? "") === group).map(o => <option key={o.key} value={o.key}>{o.label}{o.unit ? ` (${o.unit})` : ""}</option>); return group ? <optgroup key={group} label={group}>{items}</optgroup> : items; })}
        </select>
      </div>
      <div className="min-w-0 space-y-2">
        <p className="text-label-xs">Comparar con</p>
        <ComparePicker id={`${id}-comparar`} primary={selected} options={options} selected={compare} onChange={onCompare}/>
      </div>
    </div>
    {loaded !== variable
      ? <p role="status" className="py-12 text-paragraph-sm text-text-sub-600">Cargando {selected?.label ?? "la medición"}…</p>
      : <HistoryChart key={chartKey} zoomable title={title} timezone="America/Bogota" series={[series(variable, 0), ...compare.map(c => series(c.key, c.slot))]}/>}
    {empty}
    <Nota title="Cómo leer esta gráfica">{note}</Nota>
  </Section>;
}
