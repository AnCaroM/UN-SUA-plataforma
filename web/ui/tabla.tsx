import * as React from "react";
import { cn } from "./cn";

/* Tabla de datos: marco redondeado, encabezado gris claro y filas separadas por una línea fina. */

function TableRoot({ className, ...rest }: React.TableHTMLAttributes<HTMLTableElement>) {
  return <div className={cn("w-full overflow-x-auto rounded-xl border border-stroke-soft-200", className)}>
    <table className="w-full border-separate border-spacing-0" {...rest}/>
  </div>;
}

function TableHeader(props: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead {...props}/>;
}

function TableHead({ className, ...rest }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn(
    "border-b border-neutral-100 bg-neutral-50/60 px-3 py-3 text-left text-label-xs font-semibold text-text-soft-400 dark:border-stroke-soft-200 dark:bg-bg-titled-frame",
    className,
  )} {...rest}/>;
}

function TableBody({ className, ...rest }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn(
    "[&>tr:first-child>td]:pt-1.5 [&>tr:last-child>td]:pb-1.5",
    "[&>tr:not(:last-child)>td]:border-b [&>tr:not(:last-child)>td]:border-neutral-100 dark:[&>tr:not(:last-child)>td]:border-stroke-soft-200",
    className,
  )} {...rest}/>;
}

function TableRow({ className, ...rest }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("group/fila", className)} {...rest}/>;
}

function TableCell({ className, ...rest }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("h-11 px-3 align-middle transition duration-200 ease-out group-hover/fila:bg-bg-weak-50", className)} {...rest}/>;
}

export const Table = { Root: TableRoot, Header: TableHeader, Head: TableHead, Body: TableBody, Row: TableRow, Cell: TableCell };
