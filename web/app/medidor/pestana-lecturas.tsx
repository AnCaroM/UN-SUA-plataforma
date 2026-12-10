"use client";

import { useState, type FormEvent } from "react";
import { Button, Hint, Input, Label } from "@/ui";
import { RiDeleteBinLine, RiPencilLine } from "@remixicon/react";
import Section, { Nota } from "../components/section";
import { Cobertura, Origen } from "./origen";
import { bogotaALocal, enviar, fechaHora, kwh, kwhFino, localABogota, type Lectura, type Resumen } from "./tipos";

const numero = (v: FormDataEntryValue | null) => v == null || String(v).trim() === "" ? null : Number(String(v).replace(",", "."));

function Campo({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return <div className="space-y-2"><Label.Root htmlFor={id}>{label}</Label.Root>{children}{hint && <Hint.Root id={`${id}-hint`}>{hint}</Hint.Root>}</div>;
}

/** Qué sugiere comparar el avance físico con lo medido, sin decidir por la persona. */
function lectura(c: NonNullable<Lectura["comparacion"]>, convencional: boolean) {
  const m = c.medido;
  if (m.importKwh == null) return null;
  const neto = m.importKwh - (m.exportKwh ?? 0);
  return <div className="grid gap-x-6 gap-y-1 text-paragraph-sm text-text-sub-600 sm:grid-cols-2">
    <p>Importación medida: <span className="tabular-nums text-text-strong-950">{kwhFino.format(m.importKwh)} kWh</span></p>
    <p>Exportación medida: <span className="tabular-nums text-text-strong-950">{kwhFino.format(m.exportKwh ?? 0)} kWh</span></p>
    {convencional && (m.exportKwh ?? 0) > 0 && <p className="sm:col-span-2">Si el avance del medidor se parece a la importación ({kwhFino.format(m.importKwh)} kWh), el disco no descontó la exportación; si se parece a importación − exportación ({kwhFino.format(neto)} kWh), giró hacia atrás. Con cobertura incompleta, la comparación no es concluyente.</p>}
  </div>;
}

/** Registrar una lectura nueva o, con `inicial`, corregir una ya guardada. */
function FormularioLectura({ inicial, bidireccional, onGuardado, onCancelar }: { inicial?: Lectura; bidireccional: boolean; onGuardado: (r: Resumen) => void; onCancelar?: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const p = `lectura-${inicial?.id ?? "nueva"}`;

  const guardar = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formulario = event.currentTarget;
    const form = new FormData(formulario);
    const timestamp = localABogota(String(form.get("cuando")));
    if (!Number.isFinite(timestamp)) { setError("Indica la fecha y la hora de la lectura."); return; }
    setBusy(true); setError("");
    try {
      const next = await enviar({ accion: "lectura", id: inicial?.id, timestamp, importacion_kwh: numero(form.get("importacion")), exportacion_kwh: bidireccional ? numero(form.get("exportacion")) : null, nota: String(form.get("nota") ?? "") });
      if (!inicial) formulario.reset();
      onGuardado(next);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar la lectura"); }
    finally { setBusy(false); }
  };

  return <form className="grid gap-5 sm:grid-cols-2" onSubmit={guardar} aria-label={inicial ? "Corregir lectura" : undefined}>
    <Campo id={`${p}-cuando`} label="Fecha y hora · Bogotá" hint="Cuándo la leíste.">
      <Input.Root size="small"><Input.Wrapper><Input.Input id={`${p}-cuando`} name="cuando" type="datetime-local" required defaultValue={inicial ? bogotaALocal(inicial.timestamp) : undefined} max={bogotaALocal(Math.floor(Date.now() / 1000))} aria-describedby={`${p}-cuando-hint`}/></Input.Wrapper></Input.Root>
    </Campo>
    <Campo id={`${p}-importacion`} label={bidireccional ? "Importación 1.8.0 · kWh" : "Lectura · kWh"} hint="Lee los tambores de izquierda a derecha; si uno está entre dos cifras, anota la menor. La última cifra son décimas: 41478,2 y no 414782.">
      <Input.Root size="small"><Input.Wrapper><Input.Input id={`${p}-importacion`} name="importacion" type="number" inputMode="decimal" step="0.1" min="0" required defaultValue={inicial?.importacion_kwh} aria-describedby={`${p}-importacion-hint`}/></Input.Wrapper></Input.Root>
    </Campo>
    {bidireccional && <Campo id={`${p}-exportacion`} label="Exportación 2.8.0 · kWh">
      <Input.Root size="small"><Input.Wrapper><Input.Input id={`${p}-exportacion`} name="exportacion" type="number" inputMode="decimal" step="0.1" min="0" required defaultValue={inicial?.exportacion_kwh ?? undefined}/></Input.Wrapper></Input.Root>
    </Campo>}
    <Campo id={`${p}-nota`} label="Nota (opcional)">
      <Input.Root size="small"><Input.Wrapper><Input.Input id={`${p}-nota`} name="nota" maxLength={200} defaultValue={inicial?.nota} placeholder="Lectura de EBSA, leída en persona…"/></Input.Wrapper></Input.Root>
    </Campo>
    <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
      <Button.Root type="submit" variant="primary" size="small" disabled={busy}>{busy ? "Guardando…" : inicial ? "Guardar corrección" : "Guardar lectura"}</Button.Root>
      {onCancelar && <Button.Root type="button" variant="basic" size="small" onClick={onCancelar}>Cancelar</Button.Root>}
      {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
    </div>
  </form>;
}

export default function PestanaLecturas({ r, onCambio }: { r: Resumen; onCambio: (r: Resumen) => void }) {
  const [error, setError] = useState("");
  const [editando, setEditando] = useState<number | null>(null);
  const medidor = r.medidor;
  const bidireccional = medidor?.tipo === "bidireccional";

  const borrar = async (item: Lectura) => {
    if (!window.confirm(`¿Borrar la lectura de ${kwh.format(item.importacion_kwh)} kWh del ${fechaHora.format(new Date(item.timestamp * 1000))}?`)) return;
    setError("");
    try { onCambio(await enviar({ accion: "borrar_lectura", id: item.id })); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo borrar"); }
  };
  const nombres = new Map(r.medidores.map(m => [m.id, [m.marca, m.modelo].filter(Boolean).join(" ") || (m.tipo === "bidireccional" ? "Medidor bidireccional" : "Medidor convencional")]));
  const lecturas = [...r.lecturas].reverse();
  const tipoDe = (item: Lectura) => r.medidores.find(m => m.id === item.medidor_id)?.tipo;

  return <div className="space-y-8">
    <Section title="Registrar una lectura" lead="Lo que marca el medidor físico en un momento dado. Es el punto de partida de la lectura estimada." actions={<Origen id="fisico"/>}>
      {!medidor ? <p className="text-paragraph-md text-text-sub-600">Primero indica el medidor en la pestaña Equipo.</p> :
      <FormularioLectura bidireccional={bidireccional} onGuardado={onCambio}/>}
    </Section>

    <Section title="Historial de lecturas" lead="Cada lectura física comparada con lo que midió el vatímetro desde la anterior del mismo medidor. Si una quedó mal copiada, corrígela con Editar.">
      {error && <p role="alert" className="mb-4 text-paragraph-sm text-error-base">{error}</p>}
      {!lecturas.length ? <p className="text-paragraph-md text-text-sub-600">Todavía no hay lecturas registradas.</p> :
      <ol className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">{lecturas.map(item => <li key={item.id} className="space-y-3 py-5">
        {editando === item.id ? <div className="space-y-4">
          <p className="text-label-md">Corregir la lectura de {kwh.format(item.importacion_kwh)} kWh del {fechaHora.format(new Date(item.timestamp * 1000))}</p>
          <FormularioLectura inicial={item} bidireccional={tipoDe(item) === "bidireccional"} onGuardado={next => { onCambio(next); setEditando(null); }} onCancelar={() => setEditando(null)}/>
        </div> : <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-title-h6 tabular-nums">{kwh.format(item.importacion_kwh)} kWh{item.exportacion_kwh != null && <span className="text-label-md text-text-sub-600"> · exportación {kwh.format(item.exportacion_kwh)} kWh</span>}</p>
            <p className="text-paragraph-sm text-text-sub-600">{fechaHora.format(new Date(item.timestamp * 1000))} · Bogotá · {nombres.get(item.medidor_id)}{item.nota && ` · ${item.nota}`}</p>
          </div>
          <div className="flex items-center gap-2"><Origen id="fisico"/><Button.Root type="button" variant="basic" size="xsmall" onClick={() => setEditando(item.id)}><Button.Icon as={RiPencilLine}/>Editar</Button.Root><Button.Root type="button" variant="basic" mode="ghost" size="xsmall" onClick={() => borrar(item)} aria-label="Borrar lectura"><Button.Icon as={RiDeleteBinLine}/></Button.Root></div>
        </div>
        {item.comparacion ? <div className="space-y-2 rounded-xl bg-bg-weak-50 p-4">
          <div className="flex flex-wrap items-center gap-2"><p className="text-label-sm">Avance desde la lectura anterior: <span className="tabular-nums">{kwhFino.format(item.comparacion.avanceImportacion)} kWh</span>{item.comparacion.avanceExportacion != null && <> · exportación <span className="tabular-nums">{kwhFino.format(item.comparacion.avanceExportacion)} kWh</span></>}</p></div>
          <div className="flex flex-wrap items-center gap-2"><Origen id="unsua"/><span className="text-paragraph-xs text-text-sub-600"><Cobertura medido={item.comparacion.medido}/></span></div>
          {lectura(item.comparacion, tipoDe(item) === "convencional")}
        </div> : <p className="text-paragraph-sm text-text-sub-600">Primera lectura de este medidor: aquí empieza la lectura estimada.</p>}
        </>}
      </li>)}</ol>}
      <Nota title="Por qué pueden no coincidir">
        <p>El vatímetro del SEC-C y el medidor de EBSA miden en puntos y con equipos distintos, cada uno con su error de clase. UN-SUA suma una muestra por minuto como si la potencia fuera constante en ese minuto, y no completa los minutos sin muestra.</p>
        <p>Una diferencia grande con cobertura completa puede indicar una lectura mal copiada, un medidor que gira hacia atrás o cargas conectadas entre ambos puntos. UN-SUA no lo decide por ti.</p>
      </Nota>
    </Section>
  </div>;
}
