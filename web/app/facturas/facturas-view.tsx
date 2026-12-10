"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button } from "@/ui";
import { RiAddLine, RiErrorWarningLine } from "@remixicon/react";
import localFont from "next/font/local";
import Section, { Nota } from "../components/section";
import Detalle from "./detalle";
import Formulario from "./formulario";
import { comprobar, resumen } from "./comprobaciones";
import { desdeDatos, siguiente, vacio } from "./modelo";
import { consumo, dias, fecha, nombreMes, numero, pesos, sumarMeses, type Factura, type Resumen } from "./tipos";
import "./factura.css";

const barlow = localFont({
  src: [
    { path: "./fuentes/barlow-semi-condensed-500.woff2", weight: "500" },
    { path: "./fuentes/barlow-semi-condensed-600.woff2", weight: "600" },
    { path: "./fuentes/barlow-semi-condensed-700.woff2", weight: "700" },
    { path: "./fuentes/barlow-semi-condensed-800.woff2", weight: "800" },
  ],
  variable: "--font-barlow",
  display: "swap",
});

type Vista = { tipo: "lista" } | { tipo: "nueva" } | { tipo: "ver"; id: number } | { tipo: "editar"; id: number };
const leerVista = (): Vista => {
  const h = window.location.hash.slice(1);
  if (h === "nueva") return { tipo: "nueva" };
  const m = h.match(/^(factura|editar)-(\d+)$/);
  if (m) return { tipo: m[1] === "editar" ? "editar" : "ver", id: Number(m[2]) };
  return { tipo: "lista" };
};
const hashDe = (v: Vista) => v.tipo === "lista" ? "" : v.tipo === "nueva" ? "#nueva" : `#${v.tipo === "ver" ? "factura" : "editar"}-${v.id}`;

export default function FacturasView() {
  const [data, setData] = useState<Resumen | null>(null);
  const [error, setError] = useState("");
  const [vista, setVista] = useState<Vista>({ tipo: "lista" });

  useEffect(() => {
    const leer = () => setVista(leerVista());
    leer();
    window.addEventListener("hashchange", leer);
    return () => window.removeEventListener("hashchange", leer);
  }, []);
  const ir = useCallback((v: Vista) => {
    setVista(v);
    window.history.pushState(null, "", hashDe(v) || window.location.pathname);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const response = await fetch("/api/facturas", { cache: "no-store", signal: abort.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "No se pudieron consultar las facturas");
        setData(result);
      } catch (e) { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : "Error de consulta"); }
    })();
    return () => abort.abort();
  }, []);

  const facturas = useMemo(() => data?.facturas ?? [], [data]);
  const ultima = facturas.at(-1) ?? null;
  const anteriorDe = (id: number) => { const i = facturas.findIndex(f => f.id === id); return i > 0 ? facturas[i - 1].datos : null; };

  return <div className={`${barlow.variable} space-y-6`}>
    {error && <Alert.Root status="error" role="alert"><Alert.Icon as={RiErrorWarningLine}/><p>{error}</p></Alert.Root>}
    {!data && !error && <p role="status" className="text-paragraph-md text-text-sub-600">Consultando las facturas…</p>}
    {data && (() => {
      if (vista.tipo === "nueva") {
        const inicial = ultima ? siguiente(ultima.datos, ultima.id) : vacio();
        const titulo = ultima ? `Nueva factura · ${nombreMes(sumarMeses(ultima.datos.mes, 1))}` : "Primera factura";
        return <Formulario key={`nueva-${ultima?.id ?? 0}`} inicial={inicial} id={null} anterior={ultima?.datos ?? null} titulo={titulo}
          onGuardada={(r, id) => { setData(r); ir({ tipo: "ver", id }); }} onCancelar={() => ir({ tipo: "lista" })}/>;
      }
      if (vista.tipo === "ver" || vista.tipo === "editar") {
        const f = facturas.find(x => x.id === vista.id);
        if (!f) return <Section title="Factura no encontrada"><Button.Root size="small" variant="basic" onClick={() => ir({ tipo: "lista" })}>Volver a las facturas</Button.Root></Section>;
        if (vista.tipo === "editar") return <Formulario key={`editar-${f.id}-${f.actualizada}`} inicial={desdeDatos(f.datos)} id={f.id} anterior={anteriorDe(f.id)} titulo={`Editar factura de ${nombreMes(f.datos.mes)}`}
          onGuardada={(r, id) => { setData(r); ir({ tipo: "ver", id }); }} onCancelar={() => ir({ tipo: "ver", id: f.id })}/>;
        return <Detalle key={f.id} f={f} anterior={anteriorDe(f.id)} onCambio={setData} onEditar={() => ir({ tipo: "editar", id: f.id })} onVolver={() => ir({ tipo: "lista" })}/>;
      }
      return <Lista facturas={facturas} onNueva={() => ir({ tipo: "nueva" })} onVer={id => ir({ tipo: "ver", id })}/>;
    })()}
  </div>;
}

function Lista({ facturas, onNueva, onVer }: { facturas: Factura[]; onNueva: () => void; onVer: (id: number) => void }) {
  const ultima = facturas.at(-1);
  const boton = <Button.Root variant="primary" size="small" onClick={onNueva}><Button.Icon as={RiAddLine}/>{ultima ? `Registrar ${nombreMes(sumarMeses(ultima.datos.mes, 1))}` : "Registrar la primera factura"}</Button.Root>;
  return <div className="space-y-8">
    <Section title="Facturas de EBSA" lead="Cada factura se copia a mano en un formulario con la misma forma que el papel. Desde la segunda, lo que no cambia viene de la anterior." actions={boton}>
      {!facturas.length ? <div className="space-y-2 text-paragraph-md text-text-sub-600">
        <p>Todavía no hay facturas registradas.</p>
        <p>La primera pide copiar casi todo. Desde la segunda, la cuenta, los datos técnicos, la lectura anterior, el periodo y el histórico se traen de la anterior, y solo se escribe lo nuevo del mes.</p>
      </div> :
      <ol className="ebsa grid gap-3">{[...facturas].reverse().map(f => {
        const d = f.datos, n = dias(d.desde, d.hasta), c = consumo(d);
        const { avisos, errores } = resumen(comprobar(d, null));
        return <li key={f.id}><button type="button" className="ebsa-tira" onClick={() => onVer(f.id)}>
          <span className="b" aria-hidden="true"/>
          <span className="min-w-0">
            <span className="block text-label-lg capitalize">{nombreMes(d.mes)}</span>
            <span className="block text-paragraph-sm text-text-sub-600">{fecha(d.desde)} – {fecha(d.hasta)} · {n} días · {numero(c)} kWh{n && c != null ? ` · ${numero(c / n, 1)} kWh/día` : ""}
              {errores ? ` · ${errores} por revisar` : avisos ? ` · ${avisos} ${avisos === 1 ? "aviso" : "avisos"}` : ""}{f.archivos.length ? ` · ${f.archivos.length === 1 ? "1 original" : `${f.archivos.length} originales`}` : ""}</span>
          </span>
          <span className="m">{pesos(d.totalPagar)}</span>
        </button></li>;
      })}</ol>}
    </Section>
    <Section title="Cómo se guardan">
      <Nota title="Privacidad y originales">
        <p>Las facturas se guardan en la Raspberry, en <code>data/facturas.sqlite3</code>, y sus fotos o PDF en <code>data/facturas-archivos/</code>, con acceso solo para el usuario del servicio. Nada se envía a servicios externos ni se interpreta con IA.</p>
        <p>Cada vez que editas una factura, la versión anterior queda guardada.</p>
      </Nota>
    </Section>
  </div>;
}
