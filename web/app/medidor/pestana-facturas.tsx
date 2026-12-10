"use client";

import dynamic from "next/dynamic";
import { useState, type FormEvent } from "react";
import { Alert, Button, Hint, Input, Label } from "@/ui";
import { RiAddLine, RiBillLine, RiDeleteBinLine, RiErrorWarningLine, RiPencilLine } from "@remixicon/react";
import Section, { Nota } from "../components/section";
import StatCard from "../components/stat-card";
import { Cobertura, Origen } from "./origen";
import { enviar, fechaHora, kwhFino, periodo, pesos, porcentaje, tarifa, type Cargo, type Factura, type Resumen, type TipoCargo } from "./tipos";

const GraficasFacturas = dynamic(() => import("./graficas-facturas"), { ssr: false, loading: () => <p className="py-12 text-paragraph-sm">Cargando gráficas…</p> });

const TIPOS_CARGO: { id: TipoCargo; label: string }[] = [
  { id: "fijo", label: "Fijo (no depende del consumo)" },
  { id: "variable", label: "Según el consumo (contribución, subsidio)" },
  { id: "otro", label: "Otro (alumbrado, aseo, intereses…)" },
];
const SUGERENCIAS = ["Cargo fijo de comercialización", "Alumbrado público", "Contribución", "Subsidio", "Aseo", "Intereses de mora", "Ajuste a la decena", "Reconexión"];

type Borrador = { id?: number; desde: string; hasta: string; lectura_anterior: string; lectura_actual: string; consumo_kwh: string; tarifa_kwh: string; exportacion_kwh: string; valor_excedentes: string; total: string; nota: string; cargos: { concepto: string; tipo: TipoCargo; valor: string }[] };
const VACIO: Borrador = { desde: "", hasta: "", lectura_anterior: "", lectura_actual: "", consumo_kwh: "", tarifa_kwh: "", exportacion_kwh: "", valor_excedentes: "", total: "", nota: "", cargos: [] };
const s = (v: number | null) => v == null ? "" : String(v);
const deFactura = (f: Factura): Borrador => ({ id: f.id, desde: f.desde, hasta: f.hasta, lectura_anterior: s(f.lectura_anterior), lectura_actual: s(f.lectura_actual), consumo_kwh: s(f.consumo_kwh), tarifa_kwh: s(f.tarifa_kwh), exportacion_kwh: s(f.exportacion_kwh), valor_excedentes: s(f.valor_excedentes), total: s(f.total), nota: f.nota, cargos: f.cargos.map(c => ({ ...c, valor: String(c.valor) })) });
const num = (v: string) => v.trim() === "" ? null : Number(v.replace(",", "."));

function Campo({ id, label, value, onChange, type = "number", hint, required = false, step = "any" }: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string; required?: boolean; step?: string }) {
  return <div className="space-y-2">
    <Label.Root htmlFor={id}>{label}</Label.Root>
    <Input.Root size="small"><Input.Wrapper><Input.Input id={id} type={type} step={type === "number" ? step : undefined} inputMode={type === "number" ? "decimal" : undefined} value={value} required={required} onChange={event => onChange(event.target.value)} aria-describedby={hint ? `${id}-hint` : undefined}/></Input.Wrapper></Input.Root>
    {hint && <Hint.Root id={`${id}-hint`}>{hint}</Hint.Root>}
  </div>;
}

function Formulario({ inicial, onGuardado, onCancelar }: { inicial: Borrador; onGuardado: (r: Resumen) => void; onCancelar: () => void }) {
  const [b, setB] = useState(inicial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB(prev => ({ ...prev, [k]: v }));
  const setCargo = (i: number, cambio: Partial<Borrador["cargos"][number]>) => set("cargos", b.cargos.map((c, j) => j === i ? { ...c, ...cambio } : c));
  const segunLecturas = num(b.lectura_actual) != null && num(b.lectura_anterior) != null ? num(b.lectura_actual)! - num(b.lectura_anterior)! : null;

  const guardar = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      onGuardado(await enviar({
        accion: "factura", id: b.id, desde: b.desde, hasta: b.hasta,
        lectura_anterior: num(b.lectura_anterior), lectura_actual: num(b.lectura_actual), consumo_kwh: num(b.consumo_kwh),
        tarifa_kwh: num(b.tarifa_kwh), exportacion_kwh: num(b.exportacion_kwh), valor_excedentes: num(b.valor_excedentes), total: num(b.total), nota: b.nota,
        cargos: b.cargos.map(c => ({ concepto: c.concepto, tipo: c.tipo, valor: num(c.valor) })),
      }));
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar la factura"); }
    finally { setBusy(false); }
  };

  return <Section title={b.id ? "Editar factura" : "Registrar factura"} lead="Copia los valores tal como aparecen en la factura de EBSA. Lo que no trae la factura, déjalo vacío." actions={<Origen id="factura"/>}>
    <form className="space-y-7" onSubmit={guardar}>
      <fieldset className="grid gap-5 sm:grid-cols-2"><legend className="mb-3 text-label-md">Periodo facturado</legend>
        <Campo id="factura-desde" label="Desde" type="date" value={b.desde} onChange={v => set("desde", v)} required/>
        <Campo id="factura-hasta" label="Hasta" type="date" value={b.hasta} onChange={v => set("hasta", v)} required/>
      </fieldset>
      <fieldset className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4"><legend className="mb-3 text-label-md">Consumo y tarifa</legend>
        <Campo id="factura-anterior" label="Lectura anterior · kWh" value={b.lectura_anterior} onChange={v => set("lectura_anterior", v)}/>
        <Campo id="factura-actual" label="Lectura actual · kWh" value={b.lectura_actual} onChange={v => set("lectura_actual", v)}/>
        <Campo id="factura-consumo" label="Consumo facturado · kWh" value={b.consumo_kwh} onChange={v => set("consumo_kwh", v)} required hint={segunLecturas != null ? `Según las lecturas: ${kwhFino.format(segunLecturas)} kWh` : undefined}/>
        <Campo id="factura-tarifa" label="Tarifa · $/kWh" value={b.tarifa_kwh} onChange={v => set("tarifa_kwh", v)} required hint="El costo unitario (CU) que se multiplica por el consumo."/>
      </fieldset>
      <fieldset className="space-y-3"><legend className="mb-1 text-label-md">Cargos</legend>
        <p className="max-w-3xl text-paragraph-sm text-text-sub-600">Todo lo que la factura cobra o descuenta aparte del consumo × tarifa. Un subsidio o descuento va con signo menos.</p>
        <datalist id="factura-conceptos">{SUGERENCIAS.map(c => <option key={c} value={c}/>)}</datalist>
        {b.cargos.map((c, i) => <div key={i} className="grid items-end gap-3 rounded-xl p-3 ring-1 ring-stroke-soft-200 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_auto]">
          <div className="space-y-2"><Label.Root htmlFor={`cargo-${i}-concepto`}>Concepto</Label.Root><Input.Root size="small"><Input.Wrapper><Input.Input id={`cargo-${i}-concepto`} list="factura-conceptos" value={c.concepto} maxLength={80} required onChange={e => setCargo(i, { concepto: e.target.value })}/></Input.Wrapper></Input.Root></div>
          <div className="space-y-2"><Label.Root htmlFor={`cargo-${i}-tipo`}>Tipo</Label.Root>
            <select id={`cargo-${i}-tipo`} className="h-9 w-full rounded-[10px] bg-bg-white-0 px-3 text-paragraph-sm text-text-strong-950 ring-1 ring-stroke-soft-200 ring-inset focus:outline-2 focus:outline-primary-base" value={c.tipo} onChange={e => setCargo(i, { tipo: e.target.value as TipoCargo })}>{TIPOS_CARGO.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
          <div className="space-y-2"><Label.Root htmlFor={`cargo-${i}-valor`}>Valor · $</Label.Root><Input.Root size="small"><Input.Wrapper><Input.Input id={`cargo-${i}-valor`} type="number" step="any" inputMode="decimal" value={c.valor} required onChange={e => setCargo(i, { valor: e.target.value })}/></Input.Wrapper></Input.Root></div>
          <Button.Root type="button" variant="basic" mode="ghost" size="small" onClick={() => set("cargos", b.cargos.filter((_, j) => j !== i))} aria-label={`Quitar ${c.concepto || "cargo"}`}><Button.Icon as={RiDeleteBinLine}/></Button.Root>
        </div>)}
        <Button.Root type="button" variant="basic" size="small" onClick={() => set("cargos", [...b.cargos, { concepto: "", tipo: "fijo", valor: "" }])}><Button.Icon as={RiAddLine}/>Añadir cargo</Button.Root>
      </fieldset>
      <fieldset className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"><legend className="mb-3 text-label-md">Total y excedentes</legend>
        <Campo id="factura-total" label="Total a pagar · $" value={b.total} onChange={v => set("total", v)} required/>
        <Campo id="factura-exportacion" label="Energía exportada · kWh" value={b.exportacion_kwh} onChange={v => set("exportacion_kwh", v)} hint="Solo si la factura la registra."/>
        <Campo id="factura-excedentes" label="Valor reconocido por excedentes · $" value={b.valor_excedentes} onChange={v => set("valor_excedentes", v)} hint="Solo si la factura lo descuenta. No se supone ningún pago."/>
        <div className="sm:col-span-2 lg:col-span-3"><Campo id="factura-nota" label="Nota (opcional)" type="text" value={b.nota} onChange={v => set("nota", v)}/></div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button.Root type="submit" variant="primary" size="small" disabled={busy}><Button.Icon as={RiBillLine}/>{busy ? "Guardando…" : "Guardar factura"}</Button.Root>
        <Button.Root type="button" variant="basic" size="small" onClick={onCancelar}>Cancelar</Button.Root>
        {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
      </div>
    </form>
  </Section>;
}

function Detalle({ f }: { f: Factura }) {
  const fila = (label: string, valor: string, extra?: string) => <div className="flex items-baseline justify-between gap-4 border-b border-stroke-soft-200 py-2"><dt className="text-paragraph-sm text-text-sub-600">{label}{extra && <span className="block text-paragraph-xs text-text-soft-400">{extra}</span>}</dt><dd className="text-right text-label-sm tabular-nums">{valor}</dd></div>;
  const c = f.calculo;
  return <div className="grid gap-6 lg:grid-cols-2">
    <div className="space-y-2">
      <div className="flex items-center gap-2"><p className="text-label-sm">Lo que cobró EBSA</p><Origen id="factura"/></div>
      <dl>
        {f.lectura_anterior != null && f.lectura_actual != null && fila("Lecturas", `${kwhFino.format(f.lectura_anterior)} → ${kwhFino.format(f.lectura_actual)} kWh`, c.consumoSegunLecturas != null && Math.abs(c.consumoSegunLecturas - f.consumo_kwh) > 0.5 ? `La diferencia de lecturas (${kwhFino.format(c.consumoSegunLecturas)} kWh) no coincide con el consumo facturado.` : undefined)}
        {fila("Energía", pesos.format(c.energia), `${kwhFino.format(f.consumo_kwh)} kWh × ${tarifa.format(f.tarifa_kwh)}`)}
        {f.cargos.map((cargo: Cargo, i) => <div key={i}>{fila(cargo.concepto, pesos.format(cargo.valor), cargo.tipo === "fijo" ? "Cargo fijo" : cargo.tipo === "variable" ? "Según el consumo" : "Otro cargo")}</div>)}
        {f.valor_excedentes != null && fila("Excedentes reconocidos", `−${pesos.format(f.valor_excedentes)}`, f.exportacion_kwh != null ? `${kwhFino.format(f.exportacion_kwh)} kWh exportados según la factura` : undefined)}
        {fila("Total de la factura", pesos.format(f.total))}
        {Math.abs(c.sinExplicar) >= 1 && fila("Sin desglosar", pesos.format(c.sinExplicar), "Total menos lo registrado. Revisa si falta algún cargo.")}
      </dl>
    </div>
    <div className="space-y-2">
      <div className="flex items-center gap-2"><p className="text-label-sm">Lo que midió el vatímetro en el periodo</p><Origen id="unsua"/></div>
      <p className="text-paragraph-xs text-text-sub-600"><Cobertura medido={f.unsua}/></p>
      {f.unsua.importKwh != null ? <dl>
        {fila("Importación de la red", `${kwhFino.format(f.unsua.importKwh)} kWh`)}
        {fila("Generación solar", `${kwhFino.format(f.unsua.generationKwh!)} kWh`)}
        {fila("Autoconsumo", `${kwhFino.format(f.unsua.selfKwh!)} kWh`, "Generación usada en el hogar")}
        {fila("Exportación", `${kwhFino.format(f.unsua.exportKwh!)} kWh`)}
        {fila("Consumo del hogar", `${kwhFino.format(f.unsua.demandKwh!)} kWh`)}
        {fila("Ahorro estimado", f.ahorro.valor == null ? "Sin dato" : pesos.format(f.ahorro.valor), `${kwhFino.format(f.ahorro.kwh ?? 0)} kWh de autoconsumo × ${tarifa.format(f.ahorro.tarifa)}`)}
      </dl> : <p className="text-paragraph-sm text-text-sub-600">Sin muestras en este periodo: no hay ahorro que estimar.</p>}
    </div>
  </div>;
}

export default function PestanaFacturas({ r, onCambio }: { r: Resumen; onCambio: (r: Resumen) => void }) {
  const [editando, setEditando] = useState<Borrador | null>(null);
  const [error, setError] = useState("");
  const facturas = r.facturas;
  const conAhorro = facturas.filter(f => f.ahorro.valor != null);
  const ahorroFacturas = conAhorro.reduce((t, f) => t + f.ahorro.valor!, 0);
  const actual = r.periodoActual;
  const autoconsumo = facturas.reduce((t, f) => t + (f.unsua.selfKwh ?? 0), 0) + (actual?.medido.selfKwh ?? 0);
  const exportado = facturas.reduce((t, f) => t + (f.unsua.exportKwh ?? 0), 0) + (actual?.medido.exportKwh ?? 0);
  const ultima = facturas.at(-1);

  const borrar = async (f: Factura) => {
    if (!window.confirm(`¿Borrar la factura de ${periodo(f.desde, f.hasta)}?`)) return;
    try { onCambio(await enviar({ accion: "borrar_factura", id: f.id })); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo borrar"); }
  };

  if (editando) return <Formulario inicial={editando} onCancelar={() => setEditando(null)} onGuardado={next => { onCambio(next); setEditando(null); }}/>;

  return <div className="space-y-8">
    <div className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-4">
      <StatCard label="Ahorro en periodos facturados" value={conAhorro.length ? pesos.format(ahorroFacturas) : "Sin dato"} caption={conAhorro.length ? `${conAhorro.length} de ${facturas.length} facturas con muestras` : "Registra una factura de un periodo con muestras"} tone="sol"/>
      <StatCard label="Ahorro del periodo sin facturar" value={actual?.valor != null ? pesos.format(actual.valor) : "Sin dato"} caption={actual ? `Desde el ${fechaHora.format(new Date(actual.desde * 1000))}, con la tarifa de la última factura (${tarifa.format(actual.tarifa)}/kWh)` : facturas.length ? "La última factura llega hasta hoy" : "Necesita al menos una factura"} tone="sol"/>
      <StatCard label="Autoconsumo medido" value={`${kwhFino.format(autoconsumo)} kWh`} caption="En periodos facturados y el actual · Calculado por UN-SUA" tone="sol"/>
      <StatCard label="Exportación medida" value={`${kwhFino.format(exportado)} kWh`} caption="Sin valor asignado salvo el que registres de una factura" tone="neutro"/>
    </div>

    {facturas.length > 0 && <Section title="Evolución" lead="Consumo de la red, autoconsumo y exportación, y lo que costó cada factura.">
      <GraficasFacturas facturas={facturas}/>
    </Section>}

    <Section title="Facturas de EBSA" lead="Cada factura con su desglose y lo que midió UN-SUA en ese periodo."
      actions={<Button.Root variant="primary" size="small" onClick={() => setEditando({ ...VACIO, desde: ultima ? new Date(Date.parse(`${ultima.hasta}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : "", tarifa_kwh: ultima ? String(ultima.tarifa_kwh) : "", cargos: ultima ? ultima.cargos.filter(c => c.tipo === "fijo").map(c => ({ ...c, valor: String(c.valor) })) : [] })}><Button.Icon as={RiAddLine}/>Registrar factura</Button.Root>}>
      {error && <Alert.Root status="error" size="small"><Alert.Icon as={RiErrorWarningLine}/><p>{error}</p></Alert.Root>}
      {!facturas.length ? <p className="text-paragraph-md text-text-sub-600">Todavía no hay facturas registradas.</p> :
      <ol className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">{[...facturas].reverse().map(f => <li key={f.id}>
        <details className="group py-4">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <div className="space-y-0.5"><p className="text-label-md">{periodo(f.desde, f.hasta)}</p><p className="text-paragraph-sm text-text-sub-600">{kwhFino.format(f.consumo_kwh)} kWh de la red · {tarifa.format(f.tarifa_kwh)}/kWh{f.unsua.coverage ? ` · muestras en el ${porcentaje.format(f.unsua.coverage)} del periodo` : ""}</p></div>
            <div className="flex items-center gap-6 text-right"><div><p className="text-label-xs text-text-sub-600">Total</p><p className="text-label-lg tabular-nums">{pesos.format(f.total)}</p></div><div><p className="text-label-xs text-text-sub-600">Ahorro estimado</p><p className="text-label-lg tabular-nums">{f.ahorro.valor == null ? "Sin dato" : pesos.format(f.ahorro.valor)}</p></div></div>
          </summary>
          <div className="space-y-4 pt-5">
            <Detalle f={f}/>
            {f.nota && <p className="text-paragraph-sm text-text-sub-600">Nota: {f.nota}</p>}
            <div className="flex flex-wrap gap-2">
              <Button.Root type="button" variant="basic" size="xsmall" onClick={() => setEditando(deFactura(f))}><Button.Icon as={RiPencilLine}/>Editar</Button.Root>
              <Button.Root type="button" variant="basic" mode="ghost" size="xsmall" onClick={() => borrar(f)}><Button.Icon as={RiDeleteBinLine}/>Borrar</Button.Root>
            </div>
          </div>
        </details>
      </li>)}</ol>}
      <Nota title="Cómo se calcula el ahorro">
        <p><b>Ahorro estimado = autoconsumo × tarifa por kWh de esa factura.</b> El autoconsumo es la generación solar que usó el hogar (generación − exportación), sumando una muestra por minuto del vatímetro. Es energía que no pasó por el medidor de EBSA y que, sin paneles, se habría cobrado a esa tarifa.</p>
        <p>No incluye los cargos fijos, que se pagan igual con o sin paneles, ni los cargos que dependen del consumo como contribuciones o subsidios: pueden cambiar con el consumo, pero su efecto depende de reglas que UN-SUA no calcula. Tampoco incluye la exportación: solo cuenta lo que una factura registre como valor reconocido por excedentes.</p>
        <p>Si el vatímetro no tiene muestras en parte del periodo, el ahorro solo cubre los minutos medidos y no se extrapola. El periodo sin facturar usa la tarifa de la última factura registrada, y así se indica.</p>
        <p>La diferencia entre dos facturas no se atribuye a los paneles: también cambian la tarifa, los días facturados y los hábitos de consumo.</p>
      </Nota>
    </Section>
  </div>;
}
