"use client";

import { useState, type FormEvent } from "react";
import { Button, Hint, Input, Label } from "@/ui";
import { RiCheckLine } from "@remixicon/react";
import Section, { Nota } from "../components/section";
import { enviar, fechaHora, type Exportacion, type Medidor, type Resumen, type TipoMedidor } from "./tipos";

type Borrador = { tipo: TipoMedidor; exportacion: Exportacion; marca: string; modelo: string; serie: string; anio: string; constante: string; notas: string; nuevo: boolean };

// Lo que se lee en la placa del medidor fotografiado el 24 de noviembre de 2026.
// Son sugerencias para el primer registro: la persona las confirma al guardar.
const PLACA: Borrador = { tipo: "convencional", exportacion: "sin_confirmar", marca: "PAFAL", modelo: "C52", serie: "", anio: "1996", constante: "112.5", notas: "Contador trifásico electromecánico, hecho en Polonia, importado por REIAC.", nuevo: false };

const desde = (m: Medidor): Borrador => ({ tipo: m.tipo, exportacion: m.exportacion ?? "sin_confirmar", marca: m.marca, modelo: m.modelo, serie: m.serie, anio: m.anio?.toString() ?? "", constante: m.constante?.toString() ?? "", notas: m.notas, nuevo: false });

const TIPOS: { id: TipoMedidor; titulo: string; texto: string }[] = [
  { id: "convencional", titulo: "Convencional", texto: "Un solo registro de kWh. Electromecánico (disco) o electrónico de una dirección." },
  { id: "bidireccional", titulo: "Bidireccional", texto: "Registros separados de energía importada (1.8.0) y exportada (2.8.0)." },
];
const RESPUESTAS: { id: Exportacion; titulo: string; texto: string }[] = [
  { id: "sin_confirmar", titulo: "Sin confirmar", texto: "No se supone nada: la exportación se muestra aparte y el dibujo no se mueve al exportar." },
  { id: "retrocede", titulo: "Gira hacia atrás", texto: "El disco retrocede al exportar y el registro baja." },
  { id: "se_detiene", titulo: "Se detiene", texto: "Tiene bloqueo antirretorno: al exportar el disco se queda quieto." },
];

function Opcion({ name, value, checked, onChange, titulo, texto }: { name: string; value: string; checked: boolean; onChange: () => void; titulo: string; texto: string }) {
  return <label className="unsua-option">
    <input type="radio" className="sr-only" name={name} value={value} checked={checked} onChange={onChange}/>
    <span className="flex items-center gap-2 text-label-md">{titulo}<span className="unsua-option-check"><RiCheckLine aria-hidden="true"/></span></span>
    <span className="text-paragraph-sm text-text-sub-600">{texto}</span>
  </label>;
}

function Texto({ id, label, value, onChange, max = 60, type = "text", hint }: { id: string; label: string; value: string; onChange: (v: string) => void; max?: number; type?: string; hint?: string }) {
  return <div className="space-y-2">
    <Label.Root htmlFor={id}>{label}</Label.Root>
    <Input.Root size="small"><Input.Wrapper><Input.Input id={id} type={type} inputMode={type === "number" ? "decimal" : undefined} step={type === "number" ? "any" : undefined} value={value} maxLength={max} onChange={event => onChange(event.target.value)} aria-describedby={hint ? `${id}-hint` : undefined}/></Input.Wrapper></Input.Root>
    {hint && <Hint.Root id={`${id}-hint`}>{hint}</Hint.Root>}
  </div>;
}

export default function PestanaEquipo({ r, onCambio }: { r: Resumen; onCambio: (r: Resumen) => void }) {
  const actual = r.medidor;
  const [b, setB] = useState<Borrador>(() => actual ? desde(actual) : PLACA);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => { setB(prev => ({ ...prev, [k]: v })); setAviso(""); };
  const cambiaTipo = actual != null && actual.tipo !== b.tipo;
  const pafalSinD = /pafal/i.test(b.marca) && /^c52(?!.*d)/i.test(b.modelo.trim());

  const guardar = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setAviso("");
    try {
      const next = await enviar({
        accion: "configurar", tipo: b.tipo, exportacion: b.tipo === "convencional" ? b.exportacion : null,
        marca: b.marca, modelo: b.modelo, serie: b.serie, notas: b.notas, nuevo: b.nuevo,
        anio: b.anio.trim() ? Number(b.anio) : null, constante: b.constante.trim() ? Number(b.constante.replace(",", ".")) : null,
      });
      onCambio(next);
      if (next.medidor) setB(desde(next.medidor));
      setAviso(cambiaTipo || b.nuevo ? "Medidor nuevo guardado. Registra su primera lectura en Lecturas." : "Cambios guardados.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar"); }
    finally { setBusy(false); }
  };

  return <div className="space-y-8">
    <Section title="Medidor de la instalación" lead="El medidor de EBSA en la frontera. Su tipo decide qué registros se muestran y cómo se anima.">
      {!actual && <p className="max-w-3xl text-paragraph-md text-text-sub-600">Los campos vienen con lo que se lee en la placa de la foto del medidor (PAFAL tipo C52, 1996, 112,5 rev/kWh). Revísalos antes de guardar; la serie no se lee con claridad.</p>}
      <form className="space-y-7" onSubmit={guardar}>
        <fieldset className="space-y-3"><legend className="mb-3 text-label-md">Tipo de medidor</legend>
          <div className="grid gap-3 sm:grid-cols-2">{TIPOS.map(t => <Opcion key={t.id} name="tipo" value={t.id} checked={b.tipo === t.id} onChange={() => set("tipo", t.id)} titulo={t.titulo} texto={t.texto}/>)}</div>
          {cambiaTipo && <p className="text-paragraph-sm text-text-sub-600">Cambiar el tipo crea un medidor nuevo. Las lecturas del anterior se conservan, pero la lectura estimada empieza de cero hasta que registres la del nuevo.</p>}
        </fieldset>

        {b.tipo === "convencional" && <fieldset className="space-y-3"><legend className="mb-1 text-label-md">Qué hace al exportar</legend>
          <p className="max-w-3xl text-paragraph-sm text-text-sub-600">Depende del modelo. Sin confirmarlo, UN-SUA no lo supone.</p>
          <div className="grid gap-3 md:grid-cols-3">{RESPUESTAS.map(o => <Opcion key={o.id} name="exportacion" value={o.id} checked={b.exportacion === o.id} onChange={() => set("exportacion", o.id)} titulo={o.titulo} texto={o.texto}/>)}</div>
          {pafalSinD && <div className="max-w-3xl space-y-2 rounded-xl bg-bg-weak-50 p-4 text-paragraph-sm text-text-sub-600">
            <p className="text-label-sm text-text-strong-950">Lo que dice el fabricante sobre el C52</p>
            <p>En el programa de producción de MERA-PAFAL, la letra «d» en la designación significa «licznik z blokadą ruchu wstecznego» (medidor con bloqueo de giro inverso), y el C52 se ofrecía con y sin ella (C52 y C52d). La placa de este medidor dice «C52», sin «d»: es un indicio de que <b>no</b> tiene bloqueo y podría girar hacia atrás al exportar. No es una confirmación: el catálogo es de 1987 y este medidor es una versión de exportación de 1996.</p>
            <p>Para confirmarlo, mira el disco cuando el panel muestre exportación por encima de unos cientos de vatios: si gira en sentido contrario a la flecha de la placa, retrocede; si queda quieto, tiene bloqueo. También puedes comparar dos lecturas físicas en Lecturas.</p>
          </div>}
        </fieldset>}

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <Texto id="medidor-marca" label="Marca" value={b.marca} onChange={v => set("marca", v)}/>
          <Texto id="medidor-modelo" label="Modelo o tipo" value={b.modelo} onChange={v => set("modelo", v)}/>
          <Texto id="medidor-serie" label="Número de serie" value={b.serie} onChange={v => set("serie", v)}/>
          <Texto id="medidor-anio" label="Año de fabricación" type="number" value={b.anio} onChange={v => set("anio", v)}/>
          <Texto id="medidor-constante" label={b.tipo === "convencional" ? "Constante · rev/kWh" : "Constante · imp/kWh"} type="number" value={b.constante} onChange={v => set("constante", v)} hint="Está en la placa. Solo se usa para describir el medidor."/>
          <Texto id="medidor-notas" label="Notas" max={500} value={b.notas} onChange={v => set("notas", v)}/>
        </div>

        {actual && !cambiaTipo && <label className="flex items-start gap-3 text-paragraph-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary-base)]" checked={b.nuevo} onChange={event => set("nuevo", event.target.checked)}/>
          <span>EBSA instaló otro medidor del mismo tipo. <span className="text-text-sub-600">Se guarda como uno nuevo y sus lecturas empiezan aparte.</span></span>
        </label>}

        <div className="flex flex-wrap items-center gap-3">
          <Button.Root type="submit" variant="primary" size="small" disabled={busy}>{busy ? "Guardando…" : actual ? "Guardar cambios" : "Guardar medidor"}</Button.Root>
          {error && <p role="alert" className="text-paragraph-sm text-error-base">{error}</p>}
          {aviso && <p role="status" className="text-paragraph-sm text-success-base">{aviso}</p>}
        </div>
      </form>
    </Section>

    {r.medidores.length > 1 && <Section title="Medidores anteriores" lead="Se conservan con sus lecturas.">
      <ul className="divide-y divide-stroke-soft-200 border-t border-stroke-soft-200">{[...r.medidores].reverse().map(m => <li key={m.id} className="flex flex-wrap justify-between gap-2 py-3 text-paragraph-sm">
        <span className="text-label-sm">{[m.marca, m.modelo].filter(Boolean).join(" ") || "Sin marca"} · {m.tipo}{m.id === actual?.id ? " · actual" : ""}</span>
        <span className="text-text-sub-600">Registrado el {fechaHora.format(new Date(m.creado * 1000))}</span>
      </li>)}</ul>
    </Section>}

    <Section title="Medidores y autogeneración en Colombia">
      <Nota title="Qué exige la regulación">
        <p>La Resolución CREG 174 de 2021 regula la autogeneración a pequeña escala (AGPE). Según su artículo 19, un AGPE que <b>no</b> entrega excedentes no tiene que cambiar su medición; uno que sí los entrega debe cumplir los requisitos de las fronteras de generación del Código de Medida (Resolución CREG 038 de 2014), que registran por separado la energía en cada sentido.</p>
        <p>El reconocimiento de excedentes (artículo 25) requiere que un comercializador los liquide; sin uno que represente esa entrega, no se remuneran (artículo 26, parágrafo 3). Por eso UN-SUA no supone ningún pago por la exportación: solo usa el valor que registres de una factura.</p>
      </Nota>
      <Nota title="Fuentes">
        <ul className="list-disc space-y-1 pl-5">
          <li><a className="underline" href="https://gestornormativo.creg.gov.co/gestor/entorno/docs/resolucion_creg_0174_2021.htm" target="_blank" rel="noreferrer">Resolución CREG 174 de 2021</a>, artículos 3, 19, 25 y 26.</li>
          <li><a className="underline" href="https://delibra.bg.polsl.pl//Content/7217/Program%20produkcji.pdf" target="_blank" rel="noreferrer">MERA-PAFAL, programa de producción</a> (Biblioteca Digital de la Universidad Tecnológica de Silesia): designación C52 / C52d.</li>
          <li>IEC 62056-6-1 (OBIS): códigos 1.8.0 y 2.8.0 de energía activa importada y exportada.</li>
          <li>IEC 62053-11: medidores electromecánicos de energía activa, clases 0,5, 1 y 2.</li>
        </ul>
      </Nota>
    </Section>
  </div>;
}
