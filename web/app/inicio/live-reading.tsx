"use client";

import { useEffect, useState } from "react";
import { REFRESCO_MS } from "../components/refresco";

type Lectura = { potenciaW: number | null; hoyKwh: number | null; hora: number | null; estado: "cargando" | "ok" | "sin-dato" | "privado" };

const RECIENTE_S = 10 * 60;
const kw = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kwh = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hora = new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

/**
 * Lectura en vivo del inversor sobre la foto de portada. Solo muestra la
 * potencia si la última muestra tiene menos de 10 minutos; si no, «Sin dato».
 */
export default function LiveReading() {
  const [lectura, setLectura] = useState<Lectura>({ potenciaW: null, hoyKwh: null, hora: null, estado: "cargando" });

  useEffect(() => {
    let vivo = true;
    const cargar = async () => {
      try {
        const res = await fetch("/api/saj?hours=1&variable=ac_power_w", { cache: "no-store", redirect: "manual" });
        if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) { if (vivo) setLectura({ potenciaW: null, hoyKwh: null, hora: null, estado: "privado" }); return; }
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        const ts: number | null = data.latest?.timestamp ?? null;
        const reciente = ts !== null && Date.now() / 1000 - ts < RECIENTE_S;
        const potencia = reciente ? data.latest.values?.ac_power_w ?? null : null;
        const hoy = data.todayEnergy?.value ?? null;
        if (vivo) setLectura({ potenciaW: potencia, hoyKwh: hoy, hora: ts, estado: potencia === null && hoy === null ? "sin-dato" : "ok" });
      } catch {
        if (vivo) setLectura({ potenciaW: null, hoyKwh: null, hora: null, estado: "sin-dato" });
      }
    };
    cargar();
    const id = window.setInterval(cargar, REFRESCO_MS);
    return () => { vivo = false; window.clearInterval(id); };
  }, []);

  const vacio = lectura.estado === "privado" ? "Privado" : "Sin dato";
  const potencia = lectura.potenciaW === null ? vacio : `${kw.format(lectura.potenciaW / 1000)} kW`;
  const hoy = lectura.hoyKwh === null ? vacio : `${kwh.format(lectura.hoyKwh)} kWh`;
  const pie = lectura.estado === "cargando" ? "Consultando el inversor…"
    : lectura.estado === "privado" ? "Entra al panel con tu correo autorizado para ver la lectura en vivo."
    : lectura.hora === null ? "El inversor aún no ha enviado lecturas."
    : `Última lectura: ${hora.format(new Date(lectura.hora * 1000))}, hora de Bogotá`;

  return <div className="inicio-vivo" aria-live="polite">
    <div className="flex items-center gap-2 text-label-sm text-text-sub-600">
      <span className={`inicio-vivo-punto${lectura.potenciaW !== null ? " is-activo" : ""}`} aria-hidden="true"/>
      {lectura.potenciaW !== null ? "En vivo desde el inversor" : "Lectura del inversor"}
    </div>
    <dl className="mt-3 grid grid-cols-2 gap-4">
      <div><dt className="text-paragraph-xs text-text-sub-600">Potencia ahora</dt><dd className="inicio-vivo-cifra">{potencia}</dd></div>
      <div><dt className="text-paragraph-xs text-text-sub-600">Generado hoy</dt><dd className="inicio-vivo-cifra">{hoy}</dd></div>
    </dl>
    <p className="mt-3 text-paragraph-xs text-text-soft-400">{pie}</p>
  </div>;
}
