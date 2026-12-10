"use client";
import * as React from "react";
import { ResponsiveContainer, Tooltip } from "recharts";
import { cn } from "./cn";

/* Contenedor de gráficas de Recharts con los colores y la letra de UN-SUA.
   `config` da a cada serie su nombre y su color; el color queda en la variable --color-<clave>,
   que las líneas y barras usan como `var(--color-<clave>)`. */

export type ChartConfig = Record<string, { label?: React.ReactNode; color?: string }>;

const ChartContext = React.createContext<ChartConfig>({});

function ChartContainer({ config, className, style, children, ...rest }: Omit<React.HTMLAttributes<HTMLDivElement>, "children"> & {
  config: ChartConfig;
  children: React.ComponentProps<typeof ResponsiveContainer>["children"];
}) {
  const colores = Object.fromEntries(Object.entries(config).filter(([, s]) => s.color).map(([k, s]) => [`--color-${k}`, s.color]));
  return <ChartContext.Provider value={config}>
    <div className={cn(
      "flex aspect-video justify-center text-paragraph-xs",
      "[&_.recharts-cartesian-axis-tick_text]:fill-text-soft-400 [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-stroke-soft-200/50",
      "[&_.recharts-curve.recharts-tooltip-cursor]:stroke-stroke-soft-200 [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-bg-weak-50",
      "[&_.recharts-reference-line_[stroke='#ccc']]:stroke-stroke-soft-200 [&_.recharts-dot[stroke='#fff']]:stroke-transparent",
      "[&_.recharts-layer]:outline-none [&_.recharts-surface]:outline-none",
      className,
    )} style={{ ...colores, ...style } as React.CSSProperties} {...rest}>
      <ResponsiveContainer>{children}</ResponsiveContainer>
    </div>
  </ChartContext.Provider>;
}

type Punto = { dataKey?: string | number; name?: string | number; value?: string | number | null; color?: string; payload?: Record<string, unknown> & { fill?: string } };

/* Recuadro del tooltip: título arriba y una fila por serie. `formatter` dibuja la fila completa. */
function ChartTooltipContent({ active, payload, label, labelFormatter, formatter, indicator = "dot", className }: {
  active?: boolean;
  payload?: Punto[];
  label?: string | number;
  labelFormatter?: (valor: React.ReactNode, puntos: Punto[]) => React.ReactNode;
  formatter?: (valor: Punto["value"], nombre: Punto["name"], punto: Punto, i: number) => React.ReactNode;
  indicator?: "dot" | "line";
  className?: string;
}) {
  const config = React.useContext(ChartContext);
  if (!active || !payload?.length) return null;
  const titulo = labelFormatter
    ? labelFormatter(label, payload)
    : typeof label === "string" || typeof label === "number" ? config[String(label)]?.label ?? label : null;
  return <div className={cn("vidrio grid min-w-32 items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-paragraph-xs", className)}>
    {titulo != null && <div className="font-medium">{titulo}</div>}
    <div className="grid gap-1.5">
      {payload.map((p, i) => {
        const clave = String(p.name ?? p.dataKey ?? "value");
        const color = p.payload?.fill ?? p.color;
        return <div key={`${p.dataKey ?? i}`} className={cn("flex w-full flex-wrap items-stretch gap-2", indicator === "dot" && "items-center")}>
          {formatter && p.value !== undefined && p.name !== undefined ? formatter(p.value, p.name, p, i) : <>
            <span aria-hidden="true" className={cn("shrink-0 rounded-[2px]", indicator === "dot" ? "size-2.5" : "w-1")} style={{ backgroundColor: color }}/>
            <div className="flex flex-1 items-center justify-between leading-none">
              <span className="text-text-sub-600">{config[clave]?.label ?? p.name}</span>
              {p.value != null && <span className="font-medium tabular-nums text-text-strong-950">{typeof p.value === "number" ? p.value.toLocaleString("es-CO") : p.value}</span>}
            </div>
          </>}
        </div>;
      })}
    </div>
  </div>;
}

export { ChartContainer, ChartTooltipContent, Tooltip as ChartTooltip };
