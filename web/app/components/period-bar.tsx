"use client";
import { useState } from "react";
import { Button, ButtonGroup, Input } from "@/ui";
import { RiCalendarLine } from "@remixicon/react";

export type Range = { start: number; end: number };
const PERIODS = [1, 3, 6, 12, 24, 168];

/**
 * Periodo de las gráficas y descargas: últimas horas o un rango de fechas de
 * hasta siete días. Va junto a lo que cambia; todas las barras de una vista
 * comparten el mismo estado.
 */
export default function PeriodBar({ id, hours, range, shown, onHours, onRange }: { id: string; hours: number; range: Range | null; shown: Range; onHours: (hours: number) => void; onRange: (range: Range | null) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  // Bogotá es UTC−05:00 todo el año, sin depender de la zona del navegador.
  const label = (h: number) => h === 168 ? "7 días" : `${h} ${h === 1 ? "hora" : "horas"}`;
  const choose = (h: number) => { onHours(h); setError(""); setOpen(false); };
  const local = (seconds: number) => new Date((seconds - 18000) * 1000).toISOString().slice(0, 16);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="w-full text-label-sm text-text-sub-600 sm:w-auto">Periodo</span>
      {/* Desde 640 px, un grupo de botones; en el móvil, una rejilla de 3 × 2 sin desplazamiento lateral. */}
      <ButtonGroup.Root size="small" aria-label="Periodo de las gráficas" className="hidden sm:flex">{PERIODS.map(h => <ButtonGroup.Item key={h} aria-pressed={!range && hours === h} data-state={!range && hours === h ? "on" : "off"} onClick={() => choose(h)}>{label(h)}</ButtonGroup.Item>)}</ButtonGroup.Root>
      <div role="group" aria-label="Periodo de las gráficas" className="grid w-full grid-cols-3 gap-2 sm:hidden">{PERIODS.map(h => <button key={h} type="button" className="unsua-periodo" aria-pressed={!range && hours === h} onClick={() => choose(h)}>{label(h)}</button>)}</div>
      <Button.Root size="small" variant="basic" className="w-full sm:w-auto" aria-expanded={open || !!range} aria-controls={`${id}-fechas`} onClick={() => setOpen(v => !v)}><Button.Icon as={RiCalendarLine}/>Elegir fechas</Button.Root>
    </div>
    {(open || range) && <form id={`${id}-fechas`} className="grid grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const start = Math.floor(Date.parse(`${form.get("start")}:00-05:00`) / 1000);
      const end = Math.floor(Date.parse(`${form.get("end")}:00-05:00`) / 1000);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 604800 || end > Math.floor(Date.now() / 1000)) { setError("Elige inicio anterior al fin, sin fechas futuras y un máximo de siete días."); return; }
      setError(""); onRange({ start, end });
    }}>
      <div><label htmlFor={`${id}-desde`} className="mb-2 block text-label-xs">Desde · Bogotá</label><Input.Root size="small"><Input.Wrapper><Input.Input id={`${id}-desde`} name="start" type="datetime-local" defaultValue={local(shown.start)} required/></Input.Wrapper></Input.Root></div>
      <div><label htmlFor={`${id}-hasta`} className="mb-2 block text-label-xs">Hasta · Bogotá</label><Input.Root size="small"><Input.Wrapper><Input.Input id={`${id}-hasta`} name="end" type="datetime-local" defaultValue={local(shown.end)} required/></Input.Wrapper></Input.Root></div>
      <Button.Root variant="basic" size="small" type="submit">Ver rango</Button.Root>
      {range && <Button.Root variant="basic" size="small" type="button" onClick={() => { onRange(null); setError(""); setOpen(false); }}>Volver a últimas horas</Button.Root>}
    </form>}
    {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
  </div>;
}
