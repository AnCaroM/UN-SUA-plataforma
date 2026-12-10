"use client";

import { Chart } from "@/ui/chart";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { kwhFino, pesos, fechaCorta, type Factura } from "./tipos";

type Serie = { key: string; label: string; color: string; stack: string };

/** Barras por periodo. Un solo eje Y por gráfica; la leyenda nombra cada serie. */
function Barras({ titulo, filas, series, unidad, formato, nota }: {
  titulo: string; filas: Record<string, string | number | null>[]; series: Serie[]; unidad: string; formato: (v: number) => string; nota?: string;
}) {
  const config = Object.fromEntries(series.map(s => [s.key, { label: s.label, color: s.color }]));
  const ultimos = new Map<string, string>();
  for (const s of series) ultimos.set(s.stack, s.key);
  return <figure className="space-y-3">
    <figcaption className="space-y-2">
      <p className="text-label-md">{titulo} <span className="text-paragraph-sm text-text-sub-600">· {unidad}</span></p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-paragraph-xs text-text-sub-600">{series.map(s => <li key={s.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ backgroundColor: s.color }} aria-hidden="true"/>{s.label}</li>)}</ul>
    </figcaption>
    <div role="img" aria-label={`${titulo}, ${unidad}, por periodo facturado. Los valores están en la lista de facturas.`}>
      <Chart.Container config={config} className="aspect-auto h-64 w-full sm:h-72">
        <BarChart accessibilityLayer data={filas} stackOffset="sign" barCategoryGap="28%" barGap={2} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
          <XAxis dataKey="periodo" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={12}/>
          <YAxis width={72} tickLine={false} axisLine={false} tickFormatter={v => formato(Number(v))}/>
          <ReferenceLine y={0} stroke="var(--color-stroke-sub-300)"/>
          <Chart.Tooltip cursor={{ fill: "var(--color-bg-weak-50)" }} content={<Chart.TooltipContent indicator="dot" formatter={(value, name, item) => <div className="flex flex-1 items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-text-sub-600"><span className="size-2.5 rounded-[2px]" style={{ backgroundColor: item.color }} aria-hidden="true"/>{config[String(name)]?.label ?? name}</span>
            <span className="whitespace-nowrap tabular-nums text-text-strong-950">{value == null ? "Sin dato" : formato(Number(value))}</span>
          </div>}/>}/>
          {series.map(s => <Bar key={s.key} dataKey={s.key} name={s.key} stackId={s.stack} fill={s.color} stroke="var(--color-bg-white-0)" strokeWidth={1} maxBarSize={40} isAnimationActive={false} radius={ultimos.get(s.stack) === s.key ? [4, 4, 0, 0] : 0}/>)}
        </BarChart>
      </Chart.Container>
    </div>
    {nota && <p className="text-paragraph-xs text-text-sub-600">{nota}</p>}
  </figure>;
}

export default function GraficasFacturas({ facturas }: { facturas: Factura[] }) {
  const etiqueta = (f: Factura) => fechaCorta(f.hasta).replace(/ de /g, " ");
  const energia = facturas.map(f => ({
    periodo: etiqueta(f), red: f.consumo_kwh,
    autoconsumo: f.unsua.selfKwh, exportacion: f.unsua.exportKwh,
  }));
  const gasto = facturas.map(f => ({
    periodo: etiqueta(f), energia: f.calculo.energia, fijos: f.calculo.cargos.fijo,
    otros: Math.round((f.calculo.cargos.variable + f.calculo.cargos.otro - (f.valor_excedentes ?? 0)) * 100) / 100,
  }));
  return <div className="grid gap-10 xl:grid-cols-2">
    <Barras titulo="Energía por periodo" unidad="kWh" formato={v => kwhFino.format(v)} filas={energia}
      series={[
        { key: "red", label: "Consumo de la red (factura)", color: "var(--color-flow-import)", stack: "red" },
        { key: "autoconsumo", label: "Autoconsumo solar (UN-SUA)", color: "var(--color-flow-generation)", stack: "solar" },
        { key: "exportacion", label: "Exportación (UN-SUA)", color: "var(--color-flow-export)", stack: "solar" },
      ]}
      nota="La barra solar solo cubre los minutos con muestras del vatímetro; sin muestras, no hay barra. La generación es la suma de autoconsumo y exportación."/>
    <Barras titulo="Valor de cada factura" unidad="pesos" formato={v => pesos.format(v)} filas={gasto}
      series={[
        { key: "energia", label: "Energía (consumo × tarifa)", color: "var(--color-chart-1)", stack: "valor" },
        { key: "fijos", label: "Cargos fijos", color: "var(--color-chart-2)", stack: "valor" },
        { key: "otros", label: "Otros cargos y ajustes", color: "var(--color-chart-3)", stack: "valor" },
      ]}
      nota="Los subsidios y los excedentes reconocidos restan: quedan bajo la línea de cero. Lo que no registraste no aparece."/>
  </div>;
}
