"use client";
import { useState } from "react";
import { Input } from "@/ui";
import { Table } from "./table";

export type MeasurementField = {key:string;label:string;unit:string;register:string;group:string};
type Values = Record<string,number|null>|undefined;
type Group = { name: string; rows: MeasurementField[]; phases: { label: string; cells: (MeasurementField|undefined)[] }[] };

const states:Record<number,string>={1:"En espera",2:"Generando",3:"Falla reportada"};
const precise = new Intl.NumberFormat("es-CO",{maximumFractionDigits:3});
const PHASE = /^L([123]) · (.+)$/;
const normalized = (s:string) => s.normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase();

function format(field: MeasurementField, value: number|null|undefined): { text: string; unit: string } {
  if (value == null) return { text: "Sin dato", unit: "" };
  if (field.key === "status") return { text: states[value] ?? precise.format(value), unit: "" };
  if (field.unit === "código") return { text: `0x${value.toString(16).toUpperCase().padStart(4,"0")} (${value})`, unit: "" };
  return { text: precise.format(value), unit: field.unit };
}

/** Agrupa las mediciones; las que se repiten en L1, L2 y L3 van a una fila con una columna por fase. */
function byGroup(fields: MeasurementField[]): Group[] {
  const groups: Group[] = [];
  for (const field of fields) {
    const phase = PHASE.exec(field.label);
    const name = phase ? field.group.replace(/ · L[123]$/, "") : field.group;
    let group = groups.find(g => g.name === name);
    if (!group) groups.push(group = { name, rows: [], phases: [] });
    if (!phase) { group.rows.push(field); continue; }
    let row = group.phases.find(r => r.label === phase[2]);
    if (!row) group.phases.push(row = { label: phase[2], cells: [undefined, undefined, undefined] });
    row.cells[Number(phase[1]) - 1] = field;
  }
  return groups;
}

/**
 * Últimos valores de un equipo, un bloque por grupo. Cada valor es un botón que
 * lleva esa medición a la gráfica de histórico. Los grupos de `technical`
 * quedan plegados salvo que la búsqueda los alcance.
 */
export default function MeasurementTable({id,catalog,values,selected,onSelect,technical=[]}: {id:string;catalog:MeasurementField[];values:Values;selected:string;onSelect:(key:string)=>void;technical?:string[]}) {
  const [search,setSearch] = useState("");
  const fields = catalog.filter(f => normalized(`${f.label} ${f.group} ${f.unit}`).includes(normalized(search)));
  const groups = byGroup(fields);
  const main = groups.filter(g => !technical.includes(g.name));
  const extra = groups.filter(g => technical.includes(g.name));
  const count = (list: Group[]) => list.reduce((n, g) => n + g.rows.length + g.phases.reduce((m, r) => m + r.cells.filter(Boolean).length, 0), 0);

  const valor = (field: MeasurementField|undefined, compact = false) => {
    if (!field) return <span className="text-text-soft-400">—</span>;
    const { text, unit } = format(field, values?.[field.key]);
    return <button type="button" className={`unsua-valor${compact ? " unsua-valor-compacto" : ""}`} aria-pressed={selected === field.key} onClick={() => onSelect(field.key)} aria-label={`${field.label}: ${text}${unit ? ` ${unit}` : ""}. Ver su histórico`}>{text}{unit && <span>{unit}</span>}</button>;
  };
  // Por fase: tabla desde 640 px; en pantallas angostas, cada medición con sus tres valores debajo.
  const phaseTable = (group: Group) => <div key={`${group.name}-fases`}>
    <Table.Root className="hidden sm:block"><Table.Header><Table.Row><Table.Head scope="col">{group.name}</Table.Head>{["L1","L2","L3"].map(l => <Table.Head key={l} scope="col" className="text-right">{l}</Table.Head>)}</Table.Row></Table.Header><Table.Body>{group.phases.map(row => <Table.Row key={row.label}>
    <Table.Cell className="min-w-36 py-2 text-paragraph-sm">{row.label}</Table.Cell>
    {row.cells.map((field, i) => <Table.Cell key={i} className="py-2 text-right">{valor(field)}</Table.Cell>)}
  </Table.Row>)}</Table.Body></Table.Root>
    <div className="overflow-hidden rounded-xl border border-stroke-soft-200 sm:hidden">
      <p className="bg-bg-weak-50 px-3 py-3 text-label-xs font-semibold text-text-soft-400">{group.name}</p>
      {group.phases.map(row => <div key={row.label} className="space-y-2 border-t border-stroke-soft-200 px-3 py-3">
        <p className="text-paragraph-sm">{row.label}</p>
        <div className="grid grid-cols-3 gap-2">{row.cells.map((field, i) => <div key={i} className="min-w-0 space-y-1"><p className="text-label-xs text-text-soft-400">L{i + 1}</p>{valor(field, true)}</div>)}</div>
      </div>)}
    </div>
  </div>;
  const rowTable = (group: Group) => <div key={group.name} className="mb-6 break-inside-avoid last:mb-0"><Table.Root><Table.Header><Table.Row><Table.Head scope="col">{group.name}</Table.Head><Table.Head scope="col" className="text-right">Último valor</Table.Head></Table.Row></Table.Header><Table.Body>{group.rows.map(field => <Table.Row key={field.key}>
    <Table.Cell className="py-2 text-paragraph-sm">{field.label}</Table.Cell>
    <Table.Cell className="py-2 text-right">{valor(field)}</Table.Cell>
  </Table.Row>)}</Table.Body></Table.Root></div>;
  // Primero los grupos sueltos, en dos columnas si hay varios; después las tablas por fase, a todo el ancho.
  const blocks = (list: Group[]) => {
    const rows = list.filter(g => g.rows.length), phases = list.filter(g => g.phases.length);
    return <div className="space-y-6">
      {rows.length > 0 && <div className={rows.length > 1 ? "gap-6 xl:columns-2" : "max-w-2xl"}>{rows.map(rowTable)}</div>}
      {phases.map(phaseTable)}
    </div>;
  };

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="w-full max-w-sm"><label htmlFor={id} className="mb-2 block text-label-xs">Buscar medición</label><Input.Root size="small"><Input.Wrapper><Input.Input id={id} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Corriente, energía, fase…"/></Input.Wrapper></Input.Root></div>
      <p className="text-paragraph-sm text-text-sub-600" role="status">{fields.length} de {catalog.length} mediciones</p>
    </div>
    {main.length > 0 && blocks(main)}
    {extra.length > 0 && <details open={search ? true : undefined}>
      <summary className="cursor-pointer text-label-md">{extra.map((g, i) => i ? g.name.charAt(0).toLowerCase() + g.name.slice(1) : g.name).join(" y ")} · {count(extra)} mediciones</summary>
      <div className="mt-5">{blocks(extra)}</div>
    </details>}
    {!fields.length && <p className="text-paragraph-sm">No hay mediciones que coincidan con la búsqueda.</p>}
  </div>;
}
