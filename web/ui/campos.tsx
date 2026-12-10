import * as React from "react";
import { cn } from "./cn";

/* Campo de texto de UN-SUA: Root dibuja el borde y el foco, Wrapper es la etiqueta que recibe el clic
   y Input el <input>. Solo hay un tamaño (36 px), el que usa el panel. */

function InputRoot({ size: _size, className, ...rest }: React.HTMLAttributes<HTMLDivElement> & { size?: "small" }) {
  return <div className={cn(
    "group relative flex w-full overflow-hidden rounded-lg bg-bg-white-0 text-text-strong-950 shadow-regular-xs transition duration-200 ease-out",
    "before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:ring-1 before:ring-inset before:ring-stroke-soft-200 before:transition before:duration-200",
    "hover:shadow-none hover:[&:not(:has(input:focus))]:before:ring-stroke-sub-300/50",
    "has-[input:focus]:shadow-button-important-focus has-[input:focus]:before:ring-stroke-strong-950",
    "has-[input:disabled]:shadow-none has-[input:disabled]:before:ring-transparent",
    className,
  )} {...rest}/>;
}

function InputWrapper({ className, ...rest }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn(
    "group/campo flex w-full cursor-text items-center gap-2 bg-bg-white-0 px-2.5 transition duration-200 ease-out",
    "hover:[&:not(:has(input:focus))]:bg-bg-weak-50 has-[input:disabled]:pointer-events-none has-[input:disabled]:bg-bg-weak-50",
    className,
  )} {...rest}/>;
}

const InputInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function InputInput(
  { className, type = "text", ...rest }, ref,
) {
  return <input ref={ref} type={type} className={cn(
    "h-9 w-full bg-transparent text-paragraph-sm text-text-strong-950 outline-none transition duration-200 ease-out focus:outline-none",
    "placeholder:select-none placeholder:text-text-soft-400 group-hover/campo:placeholder:text-text-sub-600",
    "disabled:text-text-disabled-300 disabled:placeholder:text-text-disabled-300",
    className,
  )} {...rest}/>;
});

export const Input = { Root: InputRoot, Wrapper: InputWrapper, Input: InputInput };

/* Etiqueta de un campo. */
function LabelRoot({ className, ...rest }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("flex cursor-pointer items-center gap-px text-label-sm text-text-strong-950", className)} {...rest}/>;
}

export const Label = { Root: LabelRoot };

/* Ayuda bajo un campo. */
function HintRoot({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-1 text-paragraph-xs text-text-sub-600", className)} {...rest}/>;
}

export const Hint = { Root: HintRoot };
