"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/ui";
import { RiArrowLeftLine, RiCheckLine, RiDeleteBinLine, RiUpload2Line } from "@remixicon/react";
import Papel from "./papel";
import { comprobar, type Comprobacion } from "./comprobaciones";
import { aDatos, faltantes, malEscritos, proponer, type Borrador, type Listas } from "./modelo";
import { enviar, fecha, nombreMes, subirArchivo, type Datos, type Duplicado, type Resumen } from "./tipos";

const ICONOS = { ok: "✓", aviso: "!", mal: "×", pend: "–", info: "i" } as const;
const BORRADOR = "unsua-factura-borrador";
const MAX_BYTES = 8 * 1024 * 1024;

export function Comprobaciones({ items }: { items: Comprobacion[] }) {
  if (!items.length) return <p className="text-paragraph-sm text-text-sub-600">Aún no hay nada que comprobar.</p>;
  return <ul className="ebsa-checks">{items.map((c, i) => <li key={i} data-s={c.estado}><span className="i" aria-hidden="true">{ICONOS[c.estado]}</span><span>{c.texto}{c.nota && <small>{c.nota}</small>}</span></li>)}</ul>;
}

export function Leyenda({ siguiente }: { siguiente: boolean }) {
  return <div className="grid gap-2 text-paragraph-sm">
    <div className="flex items-center gap-3"><span className="ebsa-sw campo"/>Lo copias tú de la factura</div>
    {siguiente && <div className="flex items-center gap-3"><span className="ebsa-sw prev"/>Viene de la factura anterior: solo revísalo</div>}
    {siguiente && <div className="flex items-center gap-3"><span className="ebsa-sw auto"/>Propuesto por UN-SUA: compáralo con el papel</div>}
    <div className="flex items-center gap-3"><span className="ebsa-sw calc"/>Lo calcula UN-SUA</div>
    <div className="flex items-center gap-3"><span className="ebsa-sw gris"/>Está en la factura pero no se registra</div>
  </div>;
}

type Props = {
  inicial: Borrador;
  id: number | null;
  anterior: Datos | null;
  titulo: string;
  onGuardada: (r: Resumen, id: number) => void;
  onCancelar: () => void;
};

export default function Formulario({ inicial, id, anterior, titulo, onGuardada, onCancelar }: Props) {
  const clave = `${BORRADOR}-${id ?? "nueva"}`;
  const [b, setB] = useState<Borrador>(inicial);
  const [recuperado, setRecuperado] = useState(false);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState<{ datos: Datos; checks: Comprobacion[]; duplicados: Duplicado[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogo = useRef<HTMLDialogElement>(null);
  const archivoInput = useRef<HTMLInputElement>(null);

  // Un borrador sin guardar sobrevive a una recarga en este navegador.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(clave);
      if (raw) { const guardado = JSON.parse(raw) as Borrador; if (guardado?.campos) { setB(guardado); setRecuperado(true); } }
    } catch {}
  }, [clave]);
  useEffect(() => {
    const t = window.setTimeout(() => { try { window.localStorage.setItem(clave, JSON.stringify(b)); } catch {} }, 400);
    return () => window.clearTimeout(t);
  }, [b, clave]);
  const olvidar = () => { try { window.localStorage.removeItem(clave); } catch {} };

  const cambiar = (f: (x: Borrador) => Borrador) => setB(x => proponer(f(x)));
  const sinMarca = (marcas: Borrador["marcas"], k: string) => { if (!marcas[k]) return marcas; const m = { ...marcas }; delete m[k]; return m; };
  const onCampo = (k: string, v: string) => cambiar(x => ({ ...x, campos: { ...x.campos, [k]: v }, marcas: x.campos[k] === v ? x.marcas : sinMarca(x.marcas, k) }));
  const onHistorico = (i: number, v: string) => cambiar(x => ({ ...x, historico: x.historico.map((h, j) => j === i ? v : h), marcas: sinMarca(x.marcas, `historico.${i}`) }));
  const onLinea = (lista: Listas, i: number, campo: "concepto" | "valor", v: string) => cambiar(x => ({ ...x, [lista]: x[lista].map((l, j) => j === i ? { ...l, [campo]: v } : l), marcas: x[lista][i]?.[campo] === v ? x.marcas : sinMarca(x.marcas, `${lista}.${i}.${campo}`) }));
  const reindex = (marcas: Borrador["marcas"], lista: Listas, quitado: number) => Object.fromEntries(Object.entries(marcas).flatMap(([k, m]) => {
    const r = k.match(new RegExp(`^${lista}\\.(\\d+)\\.(.+)$`)); if (!r) return [[k, m]];
    const i = Number(r[1]); return i === quitado ? [] : [[i > quitado ? `${lista}.${i - 1}.${r[2]}` : k, m]];
  }));
  const onAgregar = (lista: Listas) => cambiar(x => ({ ...x, [lista]: [...x[lista], { concepto: "", valor: "" }] }));
  const onQuitar = (lista: Listas, i: number) => cambiar(x => ({ ...x, [lista]: x[lista].filter((_, j) => j !== i), marcas: reindex(x.marcas, lista, i) }));

  const datos = useMemo(() => aDatos(b), [b]);
  const malos = useMemo(() => new Set(malEscritos(b)), [b]);
  const checks = useMemo(() => {
    const cs = comprobar(datos, anterior);
    const propuestos = Object.values(b.marcas).filter(m => m === "auto").length;
    return propuestos ? [{ estado: "info", texto: `${propuestos} valores propuestos por UN-SUA (en gris).`, nota: "Compáralos con el papel. Si el total a pagar cuadra, coinciden todos." } satisfies Comprobacion, ...cs] : cs;
  }, [datos, anterior, b.marcas]);
  const totalCalculado = useMemo(() => {
    const base = datos.totalPeriodo ?? (datos.detalle.length ? datos.detalle.reduce((s, l) => s + (l.valor ?? 0), 0) : null);
    return base == null ? null : base + [...datos.cartera, ...datos.externos].reduce((s, l) => s + (l.valor ?? 0), 0);
  }, [datos]);
  const cuadra = datos.totalPagar == null || totalCalculado == null ? { estado: "pend" as const, texto: "Falta el total" }
    : Math.abs(datos.totalPagar - totalCalculado) < 0.5 ? { estado: "ok" as const, texto: "✓ Cuadra" }
    : { estado: "aviso" as const, texto: `${datos.totalPagar > totalCalculado ? "Faltan" : "Sobran"} $ ${Math.abs(Math.round(datos.totalPagar - totalCalculado)).toLocaleString("es-CO")}` };
  // Lo que se escribe cada mes y aún está vacío.
  const faltan = useMemo(() => {
    if (!b.anteriorId) return new Set<string>();
    const k = ["documento", "hasta", "generacion", "activa.actual", "liquidacion.valorUnitario", "pagoOportuno", "suspension", "totalPagar", "comercial.ultimoPago", "comercial.fechaUltimoPago"].filter(x => !b.campos[x]);
    (["detalle", "externos"] as const).forEach(l => b[l].forEach((x, i) => { if (!x.valor) k.push(`${l}.${i}.valor`); }));
    return new Set(k);
  }, [b]);
  const minimos = faltantes(datos);

  const elegirArchivos = (lista: FileList | null) => {
    if (!lista) return;
    const nuevos = [...lista];
    const grande = nuevos.find(f => f.size > MAX_BYTES);
    if (grande) { setError(`${grande.name} pesa más de 8 MB.`); return; }
    setError(""); setArchivos(a => [...a, ...nuevos].slice(0, 10));
  };

  const revisar = async () => {
    setError("");
    if (malos.size) { setError("Hay valores que no son números (marcados en rojo). Corrígelos antes de guardar."); return; }
    if (minimos.length) { setError(`Para guardar falta ${minimos.join(", ")}.`); return; }
    setBusy(true);
    try {
      const r = await enviar<{ duplicados: Duplicado[] }>({ accion: "revisar", id, datos });
      setRevision({ datos, checks: comprobar(datos, anterior), duplicados: r.duplicados });
      dialogo.current?.showModal();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo revisar la factura"); }
    finally { setBusy(false); }
  };

  const guardar = async () => {
    if (!revision) return;
    setBusy(true); setError("");
    try {
      let r = await enviar({ accion: "guardar", id, datos: revision.datos });
      const nuevoId = id ?? (r.id as number);
      const fallidos: string[] = [];
      for (const f of archivos) { try { r = await subirArchivo(nuevoId, f); } catch (e) { fallidos.push(e instanceof Error ? e.message : f.name); } }
      olvidar();
      dialogo.current?.close();
      if (fallidos.length) window.alert(`La factura se guardó, pero no se pudieron subir estos archivos:\n${fallidos.join("\n")}\nPuedes adjuntarlos desde la factura.`);
      onGuardada(r, nuevoId);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar la factura"); dialogo.current?.close(); }
    finally { setBusy(false); }
  };

  const descartar = () => { if (window.confirm("¿Descartar lo que llevas escrito de esta factura?")) { olvidar(); onCancelar(); } };
  const errores = revision?.checks.filter(c => c.estado === "mal").length ?? 0;
  const pendientes = faltan.size;

  return <div className="ebsa space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Button.Root type="button" variant="basic" size="small" onClick={onCancelar}><Button.Icon as={RiArrowLeftLine}/>Facturas</Button.Root>
      <h2 className="text-title-h5">{titulo}</h2>
      {b.anteriorId != null && <span className="rounded-full bg-warning-lighter px-3 py-1 text-label-xs text-warning-dark" role="status">{pendientes ? `Faltan ${pendientes} datos por copiar` : "Todo copiado"}</span>}
      <span className="flex-1"/>
      <Button.Root type="button" variant="basic" size="small" onClick={descartar}>Descartar</Button.Root>
      <Button.Root type="button" variant="primary" size="small" disabled={busy} onClick={revisar}><Button.Icon as={RiCheckLine}/>{busy ? "Revisando…" : "Revisar y guardar"}</Button.Root>
    </div>
    {recuperado && <p role="status" className="text-paragraph-sm text-text-sub-600">Recuperé lo que llevabas escrito en este navegador. Si quieres empezar de nuevo, toca «Descartar».</p>}
    {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
      <Papel b={b} malos={malos} faltan={faltan} onCampo={onCampo} onHistorico={onHistorico} onLinea={onLinea} onAgregar={onAgregar} onQuitar={onQuitar} totalCalculado={totalCalculado} cuadra={cuadra}/>
      <aside className="grid gap-4 xl:sticky xl:top-4" aria-label="Ayuda para llenar la factura">
        <section className="unsua-card space-y-3 p-4"><h3 className="text-label-md">Comprobaciones</h3><Comprobaciones items={checks}/></section>
        <section className="unsua-card space-y-3 p-4">
          <h3 className="text-label-md">Original (opcional)</h3>
          <p className="text-paragraph-sm text-text-sub-600">La foto o el PDF se guardan en la Raspberry, en privado, para consultarlos y descargarlos. No se leen ni se envían a ningún servicio.</p>
          <input ref={archivoInput} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic" multiple className="sr-only" onChange={e => { elegirArchivos(e.target.files); e.target.value = ""; }}/>
          <Button.Root type="button" variant="basic" size="small" onClick={() => archivoInput.current?.click()}><Button.Icon as={RiUpload2Line}/>Adjuntar foto o PDF</Button.Root>
          {archivos.length > 0 && <ul className="space-y-1 text-paragraph-sm">{archivos.map((f, i) => <li key={i} className="flex items-center justify-between gap-2"><span className="truncate">{f.name}</span>
            <button type="button" className="unsua-tactil text-text-sub-600" aria-label={`Quitar ${f.name}`} onClick={() => setArchivos(a => a.filter((_, j) => j !== i))}><RiDeleteBinLine aria-hidden="true" className="size-4"/></button></li>)}</ul>}
          {archivos.length > 0 && <p className="text-paragraph-xs text-text-sub-600">Se suben al guardar la factura.</p>}
        </section>
        <section className="unsua-card space-y-3 p-4"><h3 className="text-label-md">Cómo se llena</h3><Leyenda siguiente={b.anteriorId != null}/></section>
      </aside>
    </div>

    <dialog ref={dialogo} className="ebsa-dialogo" aria-labelledby="revision-titulo" onClose={() => setRevision(null)}>
      {revision && <div>
        <div className="border-b border-stroke-soft-200 px-5 py-4"><h3 id="revision-titulo" className="text-title-h6">Factura de {nombreMes(revision.datos.mes)} · así quedaría</h3>
          <p className="text-paragraph-sm text-text-sub-600">{fecha(revision.datos.desde)} – {fecha(revision.datos.hasta)} · total a pagar $ {Math.round(revision.datos.totalPagar ?? 0).toLocaleString("es-CO")}</p></div>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto px-5 py-4">
          {revision.duplicados.map(d => <div key={d.id} className="ebsa-dup"><b className="block">¿Ya la registraste?</b>Hay otra factura de {nombreMes(d.mes)} ({fecha(d.desde)} – {fecha(d.hasta)}) con {d.motivos.join(" y ")}. Si es la misma, ábrela en vez de crear otra.</div>)}
          <Comprobaciones items={revision.checks}/>
          {errores > 0 && <p className="text-paragraph-sm text-text-sub-600">Hay {errores === 1 ? "un dato que parece equivocado" : `${errores} datos que parecen equivocados`} (en rojo). Puedes volver a corregirlo o guardar así si la factura lo dice.</p>}
          {archivos.length > 0 && <p className="text-paragraph-sm text-text-sub-600">{archivos.length === 1 ? "Se subirá 1 archivo" : `Se subirán ${archivos.length} archivos`} con la factura.</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-3 border-t border-stroke-soft-200 bg-bg-weak-50 px-5 py-3">
          <Button.Root type="button" variant="basic" size="small" onClick={() => dialogo.current?.close()}>Volver a la factura</Button.Root>
          <Button.Root type="button" variant="primary" size="small" disabled={busy} onClick={guardar}>{busy ? "Guardando…" : errores || revision.duplicados.length ? "Guardar de todos modos" : "Guardar factura"}</Button.Root>
        </div>
      </div>}
    </dialog>
  </div>;
}

