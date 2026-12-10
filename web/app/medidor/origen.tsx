import type { ElementType } from "react";
import { RiBillLine, RiDashboard3Line, RiFlashlightLine, RiPlugLine } from "@remixicon/react";
import { duracion, porcentaje, type Medido } from "./tipos";

/** De dónde sale cada cifra. La etiqueta (no el color) dice el origen. */
const ORIGENES: Record<"fisico" | "equipos" | "unsua" | "factura", { label: string; icon: ElementType }> = {
  fisico: { label: "Medidor físico", icon: RiDashboard3Line },
  equipos: { label: "Comunicado por el SEC-C", icon: RiPlugLine },
  unsua: { label: "Calculado por UN-SUA", icon: RiFlashlightLine },
  factura: { label: "Factura de EBSA", icon: RiBillLine },
};
export type OrigenId = keyof typeof ORIGENES;

export function Origen({ id, label }: { id: OrigenId; label?: string }) {
  const { label: text, icon: Icon } = ORIGENES[id];
  return <span className="medidor-origen" data-origen={id}><Icon aria-hidden="true"/>{label ?? text}</span>;
}

/** Cuánto del periodo tiene muestras. Los minutos sin muestra no se completan. */
export function Cobertura({ medido, vacio = "UN-SUA no tiene muestras del vatímetro en este periodo." }: { medido: Medido; vacio?: string }) {
  if (!medido.complete) return <span>Calculando acumulados…</span>;
  if (!medido.expectedMinutes) return <span>Periodo sin duración.</span>;
  if (!medido.coveredMinutes) return <span>{vacio}</span>;
  const faltan = medido.expectedMinutes - medido.coveredMinutes;
  return <span>Cobertura {porcentaje.format(medido.coverage ?? 0)}{faltan > 0 ? ` · ${duracion(faltan)} sin muestra, que no se completan` : " · sin minutos faltantes"}.</span>;
}
