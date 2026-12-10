"use client";

import type { CSSProperties } from "react";
import { kw, kwh, type Medidor, type Muestra } from "./tipos";

export type Movimiento = "normal" | "reducido" | "ninguno";
/** Muestras más viejas que esto no mueven el medidor. */
export const FRESCA_S = 180;

export type Estado =
  | { tipo: "sin-muestra" }
  | { tipo: "desactualizado"; muestra: Muestra }
  | { tipo: "quieto"; muestra: Muestra }
  | { tipo: "importa"; muestra: Muestra; w: number }
  | { tipo: "exporta"; muestra: Muestra; w: number };

/** Qué hace el medidor con la última muestra: solo cuenta la potencia intercambiada con EBSA. */
export function estadoDe(muestra: Muestra | null, fresca: boolean, umbral: number): Estado {
  if (!muestra) return { tipo: "sin-muestra" };
  if (!fresca) return { tipo: "desactualizado", muestra };
  if (muestra.grid_power_w > umbral) return { tipo: "importa", muestra, w: muestra.grid_power_w };
  if (muestra.grid_power_w < -umbral) return { tipo: "exporta", muestra, w: -muestra.grid_power_w };
  return { tipo: "quieto", muestra };
}

/** Qué se anima y cómo, según el tipo de medidor y cómo responde a la exportación. */
export function animacion(medidor: Pick<Medidor, "tipo" | "exportacion">, estado: Estado) {
  if (estado.tipo === "importa") return { gira: "adelante" as const, w: estado.w };
  if (estado.tipo !== "exporta") return { gira: null, w: 0 };
  if (medidor.tipo === "bidireccional") return { gira: "exporta" as const, w: estado.w };
  if (medidor.exportacion === "retrocede") return { gira: "atras" as const, w: estado.w };
  return { gira: null, w: estado.w };
}

// 1 kW: una vuelta cada 3 s. Proporcional a la potencia, con límites para que se vea.
const vuelta = (w: number, factor: number) => Math.min(30, Math.max(0.8, 3000 / w)) * factor;
const pulso = (w: number, factor: number) => Math.min(10, Math.max(0.4, 2000 / w)) * factor;

function Tambores({ valor, decimas = true, quieto }: { valor: number | null; decimas?: boolean; quieto: boolean }) {
  const texto = valor == null ? null : valor.toFixed(1);
  const [entero, decimal] = texto ? texto.split(".") : ["", ""];
  const cifras = texto ? entero.padStart(5, "0").split("") : Array(5).fill(null);
  return <span className="medidor-tambores" data-quieto={quieto || undefined} aria-hidden="true">
    {cifras.map((c, i) => <Tambor key={i} cifra={c}/>)}
    {decimas && <><span className="medidor-coma">,</span><Tambor cifra={texto ? decimal : null} decima/></>}
  </span>;
}

function Tambor({ cifra, decima = false }: { cifra: string | null; decima?: boolean }) {
  const n = cifra == null ? null : Number(cifra);
  return <span className={`medidor-tambor${decima ? " is-decima" : ""}`}>
    {n == null ? <span className="medidor-tambor-vacio">–</span> :
      <span className="medidor-tambor-cinta" style={{ transform: `translateY(${-n * 10}%)` }}>{Array.from({ length: 10 }, (_, d) => <span key={d}>{d}</span>)}</span>}
  </span>;
}

export default function MedidorVisual({ medidor, importacion, exportacion, estado, movimiento }: {
  medidor: Medidor; importacion: number | null; exportacion: number | null; estado: Estado; movimiento: Movimiento;
}) {
  const factor = movimiento === "reducido" ? 4 : 1;
  const { gira, w } = animacion(medidor, estado);
  const anima = movimiento !== "ninguno" && gira !== null;
  const estilo = { "--medidor-vuelta": `${vuelta(w || 1, factor)}s`, "--medidor-pulso": `${pulso(w || 1, factor)}s` } as CSSProperties;
  const quieto = movimiento !== "normal";
  const nombre = [medidor.marca, medidor.modelo].filter(Boolean).join(" ");
  const constante = medidor.constante ? `${kwh.format(medidor.constante).replace(/,0$/, "")} ${medidor.tipo === "convencional" ? "rev/kWh" : "imp/kWh"}` : null;
  const flecha = gira === "atras" ? "←" : "→";

  if (medidor.tipo === "bidireccional") {
    const sentido = estado.tipo === "importa" ? "importa" : estado.tipo === "exporta" ? "exporta" : null;
    return <div className="medidor medidor-electronico" data-anima={anima || undefined} data-movimiento={movimiento} style={estilo}>
      <div className="medidor-carcasa">
        <div className="medidor-cabecera"><span>{nombre || "Medidor bidireccional"}</span>{constante && <span className="medidor-constante">{constante}</span>}</div>
        <div className="medidor-lcd" aria-hidden="true">
          <div className="medidor-lcd-fila" data-activa={sentido === "importa" || undefined}>
            <span className="medidor-lcd-codigo">1.8.0</span><span className="medidor-lcd-flecha">▶</span>
            <span className="medidor-lcd-valor">{importacion == null ? "------,-" : importacion.toFixed(1).padStart(8, "0").replace(".", ",")}</span><span className="medidor-lcd-unidad">kWh</span>
          </div>
          <div className="medidor-lcd-fila" data-activa={sentido === "exporta" || undefined}>
            <span className="medidor-lcd-codigo">2.8.0</span><span className="medidor-lcd-flecha">◀</span>
            <span className="medidor-lcd-valor">{exportacion == null ? "------,-" : exportacion.toFixed(1).padStart(8, "0").replace(".", ",")}</span><span className="medidor-lcd-unidad">kWh</span>
          </div>
        </div>
        <div className="medidor-pie"><span className="medidor-led" aria-hidden="true"/><span>{sentido === "importa" ? `Importando ${kw.format(w / 1000)} kW` : sentido === "exporta" ? `Exportando ${kw.format(w / 1000)} kW` : "Sin intercambio"}</span></div>
      </div>
    </div>;
  }

  return <div className="medidor medidor-convencional" data-anima={anima || undefined} data-sentido={gira ?? undefined} data-movimiento={movimiento} style={estilo}>
    <div className="medidor-carcasa">
      <div className="medidor-placa">
        <div className="medidor-cabecera"><span>{nombre || "Medidor convencional"}</span><span>Trifásico</span></div>
        <div className="medidor-registro"><Tambores valor={importacion} quieto={quieto}/><span className="medidor-unidad">kWh</span></div>
        <div className="medidor-cabecera medidor-cabecera-sub"><span>Kilovatios hora</span>{constante && <span className="medidor-constante">{constante}</span>}</div>
        <div className="medidor-ventana" aria-hidden="true">
          <div className="medidor-disco"><span className="medidor-disco-pista"><span className="medidor-disco-marca"/></span></div>
        </div>
        <div className="medidor-flecha" aria-hidden="true">{flecha}</div>
      </div>
    </div>
  </div>;
}
