"use client";
import * as React from "react";
import { cn } from "./cn";

/* Menú lateral de módulos. Root guarda el módulo activo; Trigger lo cambia y Content muestra el
   contenido del activo. El marcado sigue el patrón de pestañas de ARIA (tablist, tab, tabpanel). */

type Menu = { valor: string; cambiar: (valor: string) => void };
const MenuContext = React.createContext<Menu>({ valor: "", cambiar: () => {} });

function TabMenuVerticalRoot({ value, onValueChange, ...rest }: Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> & { value: string; onValueChange: (valor: string) => void }) {
  const menu = React.useMemo(() => ({ valor: value, cambiar: onValueChange }), [value, onValueChange]);
  return <MenuContext.Provider value={menu}><div {...rest}/></MenuContext.Provider>;
}

function TabMenuVerticalList({ className, onKeyDown, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  // Flechas arriba y abajo recorren las opciones, como en un tablist vertical.
  function teclas(e: React.KeyboardEvent<HTMLDivElement>) {
    onKeyDown?.(e);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const opciones = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    const i = opciones.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    opciones[(i + (e.key === "ArrowDown" ? 1 : opciones.length - 1)) % opciones.length].focus();
  }
  return <div role="tablist" aria-orientation="vertical" className={cn("w-full space-y-0.5", className)} onKeyDown={teclas} {...rest}/>;
}

function TabMenuVerticalTrigger({ value, className, children, onClick, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) {
  const { valor, cambiar } = React.useContext(MenuContext);
  const activo = valor === value;
  return <button type="button" role="tab" aria-selected={activo} data-state={activo ? "active" : "inactive"} tabIndex={activo || !valor ? 0 : -1}
    onClick={e => { onClick?.(e); if (!e.defaultPrevented) cambiar(value); }}
    className={cn(
      "group/opcion relative isolate grid w-full cursor-pointer grid-flow-col grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 rounded-lg px-2 py-1.5",
      "text-left text-label-sm font-normal text-text-sub-600 outline-none transition duration-200 ease-out",
      "hover:bg-neutral-200/70 focus:outline-none dark:hover:bg-bg-white-0 data-[state=active]:text-text-strong-950",
      className,
    )} {...rest}>
    <span aria-hidden="true" className="vidrio pointer-events-none absolute inset-0 -z-10 rounded-[inherit] opacity-0 transition-opacity duration-300 group-data-[state=active]/opcion:opacity-100"/>
    {children}
  </button>;
}

function TabMenuVerticalIcon({ as: C, className, ...rest }: { as: React.ElementType; className?: string } & Record<string, unknown>) {
  return <C aria-hidden="true" className={cn("size-5 text-text-sub-600 transition duration-200 ease-out group-data-[state=active]/opcion:text-primary-base", className)} {...rest}/>;
}

function TabMenuVerticalContent({ value, ...rest }: React.HTMLAttributes<HTMLDivElement> & { value: string }) {
  const { valor } = React.useContext(MenuContext);
  if (valor !== value) return null;
  return <div role="tabpanel" data-state="active" {...rest}/>;
}

export { TabMenuVerticalRoot, TabMenuVerticalList, TabMenuVerticalTrigger, TabMenuVerticalIcon, TabMenuVerticalContent };
