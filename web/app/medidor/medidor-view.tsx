"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button } from "@/ui";
import { RiBillLine, RiDashboard3Line, RiFileList3Line, RiErrorWarningLine, RiRefreshLine, RiSettings4Line } from "@remixicon/react";
import { REFRESCO_MS } from "../components/refresco";
import PestanaEquipo from "./pestana-equipo";
import PestanaFacturas from "./pestana-facturas";
import PestanaLecturas from "./pestana-lecturas";
import PestanaMedidor from "./pestana-medidor";
import type { Resumen } from "./tipos";
import "./medidor.css";

const tabs = [
  { id: "medidor", label: "Medidor", icon: RiDashboard3Line },
  { id: "lecturas", label: "Lecturas", icon: RiFileList3Line },
  { id: "facturas", label: "Facturas", icon: RiBillLine },
  { id: "equipo", label: "Equipo", icon: RiSettings4Line },
] as const;
type Tab = typeof tabs[number]["id"];

export default function MedidorView() {
  const [tab, setTab] = useState<Tab>("medidor");
  const [data, setData] = useState<Resumen | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const read = () => { const id = window.location.hash.slice(1); if (tabs.some(t => t.id === id)) setTab(id as Tab); };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const choose = useCallback((id: Tab) => { setTab(id); window.history.replaceState(null, "", `#${id}`); }, []);

  // Una consulta por minuto, como la captura; más seguido mientras se calculan acumulados.
  const calculando = (data?.calculando ?? 0) > 0;
  useEffect(() => {
    const abort = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch("/api/medidor", { cache: "no-store", signal: abort.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "No se pudo consultar el medidor");
        if (!abort.signal.aborted) { setData(result); setError(""); }
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Error de consulta");
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, calculando ? 5000 : REFRESCO_MS);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [revision, calculando]);

  return <div className="space-y-8">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-stroke-soft-200">
      <div role="tablist" aria-label="Módulos del medidor" className="unsua-tabs -mb-px w-full min-w-0 sm:w-auto" onKeyDown={event => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        const next = tabs[(tabs.findIndex(t => t.id === tab) + step + tabs.length) % tabs.length];
        choose(next.id); refs.current[next.id]?.focus();
      }}>
        {tabs.map(t => <button key={t.id} ref={node => { refs.current[t.id] = node; }} type="button" role="tab" id={`pestana-${t.id}`} aria-selected={tab === t.id} aria-controls="vista-medidor" tabIndex={tab === t.id ? 0 : -1} className="unsua-tab" onClick={() => choose(t.id)}><t.icon aria-hidden="true"/><span>{t.label}</span></button>)}
      </div>
      <div className="flex w-full justify-end pb-3 sm:w-auto sm:pb-2">
        <Button.Root size="small" variant="basic" onClick={() => setRevision(r => r + 1)}><Button.Icon as={RiRefreshLine}/>Actualizar</Button.Root>
      </div>
    </div>

    {error && <Alert.Root status="error" role="alert"><Alert.Icon as={RiErrorWarningLine}/><p>{error}. {data ? "Los valores visibles son de la última consulta recibida." : ""}</p></Alert.Root>}
    {calculando && <p role="status" className="text-paragraph-sm text-text-sub-600">Calculando los acumulados de las muestras guardadas… Las cifras de energía aparecen al terminar.</p>}
    {!data && !error && <p role="status" className="text-paragraph-md text-text-sub-600">Consultando el medidor…</p>}

    {data && <div role="tabpanel" id="vista-medidor" aria-labelledby={`pestana-${tab}`}>
      {tab === "medidor" && <PestanaMedidor r={data} onLecturas={() => choose("lecturas")} onEquipo={() => choose("equipo")}/>}
      {tab === "lecturas" && <PestanaLecturas r={data} onCambio={setData}/>}
      {tab === "facturas" && <PestanaFacturas r={data} onCambio={setData}/>}
      {tab === "equipo" && <PestanaEquipo key={data.medidor?.id ?? "nuevo"} r={data} onCambio={setData}/>}
    </div>}
  </div>;
}
