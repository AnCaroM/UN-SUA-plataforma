"use client";

import { useMemo, useRef, useState } from "react";
import { Button } from "@/ui";
import { RiArrowLeftLine, RiDeleteBinLine, RiDownloadLine, RiPencilLine, RiUpload2Line } from "@remixicon/react";
import Papel from "./papel";
import { Comprobaciones } from "./formulario";
import { comprobar, resumen } from "./comprobaciones";
import { desdeDatos } from "./modelo";
import { consumo, dias, enviar, fecha, nombreMes, numero, pesos, subirArchivo, type Datos, type Factura, type Resumen } from "./tipos";

const hora = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const peso = (bytes: number) => bytes > 1048576 ? `${(bytes / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.ceil(bytes / 1024)} KB`;

export default function Detalle({ f, anterior, onCambio, onEditar, onVolver }: { f: Factura; anterior: Datos | null; onCambio: (r: Resumen) => void; onEditar: () => void; onVolver: () => void }) {
  const d = f.datos;
  const b = useMemo(() => desdeDatos(d), [d]);
  const checks = useMemo(() => comprobar(d, anterior), [d, anterior]);
  const { avisos, errores } = resumen(checks);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const n = dias(d.desde, d.hasta), c = consumo(d);

  const subir = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError("");
    try { for (const file of files) { if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name} pesa más de 8 MB.`); onCambio(await subirArchivo(f.id, file)); } }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo subir el archivo"); }
    finally { setBusy(false); }
  };
  const quitarArchivo = async (id: number, nombre: string) => {
    if (!window.confirm(`¿Quitar ${nombre} de esta factura? El archivo se borra de la Raspberry.`)) return;
    try { onCambio(await enviar({ accion: "borrar_archivo", id })); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo quitar"); }
  };
  const borrar = async () => {
    if (!window.confirm(`¿Borrar la factura de ${nombreMes(d.mes)}? También se borran sus originales y su historial de cambios.`)) return;
    try { onCambio(await enviar({ accion: "borrar", id: f.id })); onVolver(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo borrar"); }
  };

  const sello = <div className="sello">Registrada<small>{hora.format(new Date(f.creada * 1000))}{errores ? ` · ${errores} por revisar` : avisos ? ` · ${avisos} ${avisos === 1 ? "aviso" : "avisos"}` : " · todo cuadra"}</small></div>;

  return <div className="ebsa space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Button.Root type="button" variant="basic" size="small" onClick={onVolver}><Button.Icon as={RiArrowLeftLine}/>Facturas</Button.Root>
      <h2 className="text-title-h5">Factura de {nombreMes(d.mes)}</h2>
      <span className="flex-1"/>
      <Button.Root type="button" variant="basic" size="small" onClick={borrar}><Button.Icon as={RiDeleteBinLine}/>Borrar</Button.Root>
      <Button.Root type="button" variant="primary" size="small" onClick={onEditar}><Button.Icon as={RiPencilLine}/>Editar</Button.Root>
    </div>
    <p className="text-paragraph-md text-text-sub-600">{fecha(d.desde)} – {fecha(d.hasta)} · {n} días · {numero(c)} kWh{n && c != null ? ` · ${numero(c / n, 1)} kWh/día` : ""} · total {pesos(d.totalPagar)}</p>
    {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <Papel b={b} soloLectura sello={sello}/>
      <aside className="grid gap-4 xl:sticky xl:top-4" aria-label="Información de la factura">
        <section className="unsua-card space-y-3 p-4"><h3 className="text-label-md">Comprobaciones</h3><Comprobaciones items={checks}/></section>
        <section className="unsua-card space-y-3 p-4">
          <h3 className="text-label-md">Original</h3>
          {f.archivos.length ? <ul className="space-y-2">{f.archivos.map(a => <li key={a.id} className="flex items-center gap-2 text-paragraph-sm">
            <a className="min-w-0 flex-1 truncate underline" href={`/api/facturas/archivo?id=${a.id}`} target="_blank" rel="noreferrer">{a.nombre}</a>
            <span className="text-text-sub-600">{peso(a.bytes)}</span>
            <a className="unsua-tactil" href={`/api/facturas/archivo?id=${a.id}&descargar=1`} aria-label={`Descargar ${a.nombre}`}><RiDownloadLine aria-hidden="true" className="size-4"/></a>
            <button type="button" className="unsua-tactil text-text-sub-600" aria-label={`Quitar ${a.nombre}`} onClick={() => quitarArchivo(a.id, a.nombre)}><RiDeleteBinLine aria-hidden="true" className="size-4"/></button>
          </li>)}</ul> : <p className="text-paragraph-sm text-text-sub-600">Sin foto ni PDF adjunto.</p>}
          <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic" multiple className="sr-only" onChange={e => { void subir(e.target.files); e.target.value = ""; }}/>
          <Button.Root type="button" variant="basic" size="small" disabled={busy} onClick={() => input.current?.click()}><Button.Icon as={RiUpload2Line}/>{busy ? "Subiendo…" : "Adjuntar foto o PDF"}</Button.Root>
        </section>
        <section className="unsua-card space-y-2 p-4">
          <h3 className="text-label-md">Registro</h3>
          <p className="text-paragraph-sm text-text-sub-600">Registrada el {hora.format(new Date(f.creada * 1000))}.{f.cambios ? ` Editada ${f.cambios === 1 ? "una vez" : `${f.cambios} veces`}; la última, el ${hora.format(new Date(f.actualizada * 1000))}. Cada versión anterior queda guardada.` : " Sin ediciones."}</p>
        </section>
      </aside>
    </div>
  </div>;
}
