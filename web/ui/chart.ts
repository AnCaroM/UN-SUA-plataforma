// Gráficas aparte del índice, para que Recharts solo entre en las páginas que las usan.
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./grafica";

export type { ChartConfig } from "./grafica";
export const Chart = { Container: ChartContainer, Tooltip: ChartTooltip, TooltipContent: ChartTooltipContent };
