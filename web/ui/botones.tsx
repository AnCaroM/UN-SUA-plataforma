import * as React from "react";
import { cn } from "./cn";

/* Botones de UN-SUA. Variantes que usa el panel:
   - primary: la acción principal, en verde UN-SUA (bg-strong-950).
   - basic: acción secundaria, fondo blanco con borde suave.
   mode="ghost" deja el mismo aspecto con el borde por dentro (ring-inset). */

type Variante = "primary" | "basic";
type Modo = "filled" | "ghost";
type Tamano = "medium" | "small" | "xsmall";

const BASE = [
  "group relative inline-flex cursor-pointer items-center justify-center whitespace-nowrap outline-none",
  "transition duration-200 ease-out focus:outline-none",
  "disabled:pointer-events-none disabled:bg-bg-weak-50 disabled:text-text-disabled-300 disabled:ring-transparent",
].join(" ");

const TAMANOS: Record<Tamano, string> = {
  medium: "h-10 gap-3 rounded-10 px-3.5 text-label-sm",
  small: "h-9 gap-3 rounded-lg px-3 text-label-sm",
  xsmall: "h-8 gap-2.5 rounded-lg px-2.5 text-label-sm",
};

const SECUNDARIO = [
  "bg-bg-white-0 text-text-sub-600 ring-1 ring-stroke-soft-200",
  "hover:bg-bg-weak-50 hover:text-text-strong-950 hover:ring-stroke-sub-300/50 dark:hover:ring-neutral-700",
  "focus-visible:text-text-strong-950 focus-visible:shadow-button-important-focus focus-visible:ring-stroke-strong-950",
].join(" ");

const ASPECTO: Record<Variante, Record<Modo, string>> = {
  primary: {
    filled: "bg-bg-strong-950 text-text-white-0 hover:bg-bg-surface-800 focus-visible:shadow-button-primary-focus",
    ghost: [
      "bg-transparent text-text-sub-600 ring-1 ring-inset ring-transparent hover:bg-bg-weak-50 hover:text-text-strong-950",
      "focus-visible:bg-bg-white-0 focus-visible:text-text-strong-950 focus-visible:shadow-button-important-focus focus-visible:ring-stroke-strong-950",
    ].join(" "),
  },
  basic: { filled: SECUNDARIO, ghost: `${SECUNDARIO} ring-inset` },
};

type BotonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variante;
  mode?: Modo;
  size?: Tamano;
  /** Aplica el aspecto del botón a su único hijo (p. ej. un enlace) en lugar de crear un <button>. */
  asChild?: boolean;
};

const ButtonRoot = React.forwardRef<HTMLButtonElement, BotonProps>(function ButtonRoot(
  { variant = "primary", mode = "filled", size = "small", asChild, className, children, ...rest }, ref,
) {
  const clases = cn(BASE, TAMANOS[size], ASPECTO[variant][mode], className);
  if (asChild && React.isValidElement<{ className?: string }>(children)) {
    return React.cloneElement(children, { ...rest, className: cn(clases, children.props.className) } as React.HTMLAttributes<HTMLElement>);
  }
  return <button ref={ref} className={clases} {...rest}>{children}</button>;
});

type IconoProps = { as: React.ElementType; className?: string } & Record<string, unknown>;

function ButtonIcon({ as: Icono, className, ...rest }: IconoProps) {
  return <Icono aria-hidden="true" className={cn("-mx-1 flex size-5 shrink-0 items-center justify-center", className)} {...rest}/>;
}

export const Button = { Root: ButtonRoot, Icon: ButtonIcon };

/* Botón destacado del asistente: el mismo verde con un brillo suave arriba. */
const FancyButtonRoot = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { size?: "small" }>(
  function FancyButtonRoot({ size: _size, className, children, ...rest }, ref) {
    return <button ref={ref} className={cn(
      "group relative inline-flex h-9 cursor-pointer items-center justify-center gap-3 overflow-hidden whitespace-nowrap rounded-lg px-3 text-label-sm outline-none",
      "bg-bg-strong-950 text-text-white-0 ring-1 ring-fancy-ring-neutral shadow-regular-xs transition duration-200 ease-out",
      "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:bg-gradient-to-b after:from-white/20 after:to-transparent after:opacity-60 after:transition after:duration-200",
      "hover:bg-bg-surface-800 hover:after:opacity-90 focus:outline-none focus-visible:shadow-button-primary-focus",
      "disabled:pointer-events-none disabled:bg-bg-weak-50 disabled:text-text-disabled-300 disabled:shadow-none disabled:ring-transparent disabled:after:hidden",
      className,
    )} {...rest}>{children}</button>;
  });

function FancyButtonIcon({ as: Icono, className, ...rest }: IconoProps) {
  return <Icono aria-hidden="true" className={cn("relative z-10 -mx-1 size-5 shrink-0", className)} {...rest}/>;
}

export const FancyButton = { Root: FancyButtonRoot, Icon: FancyButtonIcon };

/* Grupo de botones unidos (p. ej. el selector de periodo). El activo lleva data-state="on". */
function ButtonGroupRoot({ size: _size, className, ...rest }: React.HTMLAttributes<HTMLDivElement> & { size?: "small" }) {
  return <div role="group" className={cn("flex -space-x-[1.5px]", className)} {...rest}/>;
}

const ButtonGroupItem = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { "data-state"?: string }>(
  function ButtonGroupItem({ className, type = "button", ...rest }, ref) {
    return <button ref={ref} type={type} className={cn(
      "group relative flex h-9 cursor-pointer items-center justify-center gap-4 whitespace-nowrap border border-stroke-soft-200 bg-bg-white-0 px-4 text-center text-label-sm text-text-sub-600 outline-none",
      "transition duration-200 ease-out first:rounded-l-lg last:rounded-r-lg hover:bg-bg-weak-50 focus:bg-bg-weak-50 focus:outline-none",
      "data-[state=on]:bg-bg-weak-50 data-[state=on]:text-text-strong-950",
      "disabled:pointer-events-none disabled:bg-bg-weak-50 disabled:text-text-disabled-300",
      className,
    )} {...rest}/>;
  });

function ButtonGroupIcon({ as: Icono, className, ...rest }: IconoProps) {
  return <Icono aria-hidden="true" className={cn("-mx-2 size-5 shrink-0", className)} {...rest}/>;
}

export const ButtonGroup = { Root: ButtonGroupRoot, Item: ButtonGroupItem, Icon: ButtonGroupIcon };
