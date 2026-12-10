import * as React from "react";
import { cn } from "./cn";

type Icono = { as: React.ElementType; className?: string } & Record<string, unknown>;

/* Insignia: estado corto en una línea (Vatímetro al día, Fallas, etc.). */
type ColorInsignia = "gray" | "green" | "orange" | "red";
const COLORES: Record<ColorInsignia, string> = {
  gray: "bg-information-lighter text-information-base dark:bg-information-light dark:text-information-dark",
  green: "bg-success-lighter text-success-base dark:bg-success-light dark:text-success-dark",
  orange: "bg-warning-lighter text-warning-base dark:bg-warning-light dark:text-warning-dark",
  red: "bg-error-lighter text-error-base dark:bg-error-light dark:text-error-dark",
};

function BadgeRoot({ color = "gray", size: _size, className, ...rest }: Omit<React.HTMLAttributes<HTMLDivElement>, "color"> & { color?: ColorInsignia; size?: "small" }) {
  return <div className={cn(
    "inline-flex h-5 items-center justify-center gap-1.5 rounded-lg px-1.5 text-label-2xs font-medium ring-1 ring-inset ring-current/20 has-[>.punto]:gap-2",
    "transition duration-200 ease-out", COLORES[color], className,
  )} {...rest}/>;
}

function BadgeIcon({ as: C, className, ...rest }: Icono) {
  return <C aria-hidden="true" className={cn("-mx-1 size-3 shrink-0", className)} {...rest}/>;
}

function BadgeDot({ className, ...rest }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span aria-hidden="true" className={cn("punto -mx-2 flex size-4 items-center justify-center before:size-1 before:rounded-full before:bg-current", className)} {...rest}/>;
}

export const Badge = { Root: BadgeRoot, Icon: BadgeIcon, Dot: BadgeDot };

/* Aviso en línea: error o información, con un ícono opcional al inicio. */
type Estado = "error" | "information";
const FONDOS: Record<Estado, string> = { error: "bg-error-lighter/40", information: "bg-information-lighter/40" };
const ICONOS: Record<Estado, string> = { error: "[&>svg:first-child]:text-error-base", information: "[&>svg:first-child]:text-text-strong-950" };

function AlertRoot({ status = "information", size: _size, className, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { status?: Estado; size?: "small" }) {
  return <div className={cn("w-full rounded-lg px-2.5 py-2 text-paragraph-sm text-text-strong-950 vidrio aparecer", FONDOS[status], className)} {...rest}>
    <div className={cn("grid w-full grid-flow-col grid-cols-1 items-start gap-2 has-[>svg:first-child]:grid-cols-[auto_minmax(0,1fr)]", ICONOS[status])}>{children}</div>
  </div>;
}

function AlertIcon({ as: C, className, ...rest }: Icono) {
  return <C aria-hidden="true" className={cn("size-5 shrink-0", className)} {...rest}/>;
}

export const Alert = { Root: AlertRoot, Icon: AlertIcon };

/* Línea divisoria horizontal. */
function DividerRoot({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div role="separator" className={cn("h-px w-full bg-stroke-soft-200", className)} {...rest}/>;
}

export const Divider = { Root: DividerRoot };
