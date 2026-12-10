"use client";

import { RiCloseLine } from "@remixicon/react";

/** Muestra de color de cada serie. Literales para que Tailwind los genere. */
export const SERIES_SWATCH = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];
export const MAX_COMPARE = 3;

export type CompareOption = { key: string; label: string; unit: string; group?: string };
export type CompareItem = { key: string; slot: number };

/** Añade una variable con el primer color libre; los demás conservan el suyo. */
export function addCompare(list: CompareItem[], key: string): CompareItem[] {
  if (list.length >= MAX_COMPARE || list.some(item => item.key === key)) return list;
  const slot = [1, 2, 3].find(s => !list.some(item => item.slot === s))!;
  return [...list, { key, slot }];
}

/**
 * Elige variables adicionales para dibujar como líneas en la gráfica.
 * La variable principal siempre usa el primer color.
 */
export default function ComparePicker({ id, options, primary, selected, onChange }: { id: string; options: CompareOption[]; primary: CompareOption | undefined; selected: CompareItem[]; onChange: (next: CompareItem[]) => void }) {
  const byKey = new Map(options.map(option => [option.key, option]));
  const available = options.filter(option => option.key !== primary?.key && !selected.some(item => item.key === option.key));
  const groups = [...new Set(available.map(option => option.group ?? ""))];
  const full = selected.length >= MAX_COMPARE;
  const chip = "inline-flex min-h-8 items-center gap-2 rounded-lg bg-bg-white-0 px-2.5 text-label-xs text-text-strong-950 ring-1 ring-stroke-soft-200";
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      {primary && <span className={chip}><span className={`h-0.5 w-4 rounded-full ${SERIES_SWATCH[0]}`} aria-hidden="true"/>{primary.label}<span className="text-text-soft-400">Principal</span></span>}
      {selected.map(item => {
        const option = byKey.get(item.key);
        return <span key={item.key} className={`${chip} pr-1`}>
          <span className={`h-0.5 w-4 rounded-full ${SERIES_SWATCH[item.slot]}`} aria-hidden="true"/>{option?.label ?? item.key}{option?.unit && <span className="text-text-soft-400">{option.unit}</span>}
          <button type="button" onClick={() => onChange(selected.filter(other => other.key !== item.key))} className="flex size-6 cursor-pointer items-center justify-center rounded-md text-text-sub-600 hover:bg-bg-weak-50 hover:text-text-strong-950" aria-label={`Quitar ${option?.label ?? item.key} de la gráfica`}><RiCloseLine className="size-4" aria-hidden="true"/></button>
        </span>;
      })}
      <label htmlFor={id} className="sr-only">Añadir una variable a la gráfica</label>
      <select id={id} value="" disabled={full || !available.length} onChange={event => { if (event.target.value) onChange(addCompare(selected, event.target.value)); }}
        className="h-8 max-w-full cursor-pointer rounded-lg bg-bg-white-0 px-2.5 text-label-xs text-text-sub-600 ring-1 ring-stroke-soft-200 hover:ring-stroke-sub-300 disabled:cursor-not-allowed disabled:text-text-disabled-300">
        <option value="">{full ? "Máximo 3 variables más" : "+ Añadir otra variable"}</option>
        {groups.map(group => {
          const items = available.filter(option => (option.group ?? "") === group).map(option => <option key={option.key} value={option.key}>{option.label}{option.unit ? ` (${option.unit})` : ""}</option>);
          return group ? <optgroup key={group} label={group}>{items}</optgroup> : items;
        })}
      </select>
    </div>
  </div>;
}
