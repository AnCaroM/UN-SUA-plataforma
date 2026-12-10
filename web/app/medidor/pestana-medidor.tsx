"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, ButtonGroup } from "@/ui";
import { RiAddLine, RiInformationLine } from "@remixicon/react";
import Section, { Nota } from "../components/section";
import MedidorVisual, { animacion, estadoDe, FRESCA_S, type Estado, type Movimiento } from "./medidor-visual";
import { Cobertura, Origen } from "./origen";
import { fechaHora, hora, kw, kwh, kwhFino, type Resumen } from "./tipos";

const MOVIMIENTOS: { id: Movimiento; label: string }[] = [
  { id: "normal", label: "Normal" }, { id: "reducido", label: "Reducido" }, { id: "ninguno", label: "Sin movimiento" },
];
const CLAVE = "unsua-medidor-movimiento";

/** Preferencia por navegador; si no hay, sigue a «reducir movimiento» del sistema. */
function useMovimiento(): [Movimiento, (m: Movimiento) => void] {
  const [movimiento, setMovimiento] = useState<Movimiento>("normal");
  useEffect(() => {
    let guardado: string | null = null;
    try { guardado = window.localStorage.getItem(CLAVE); } catch {}
    if (guardado === "normal" || guardado === "reducido" || guardado === "ninguno") setMovimiento(guardado);
    else if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setMovimiento("ninguno");
  }, []);
  return [movimiento, m => { setMovimiento(m); try { window.localStorage.setItem(CLAVE, m); } catch {} }];
}

/** Segundos desde la muestra, actualizado cada 5 s para el «hace …». */
function useEdad(timestamp: number | undefined) {
  const [ahora, setAhora] = useState(() => Date.now() / 1000);
  useEffect(() => { const id = window.setInterval(() => setAhora(Date.now() / 1000), 5000); return () => window.clearInterval(id); }, []);
  return timestamp == null ? null : Math.max(0, Math.round(ahora - timestamp));
}
const hace = (s: number) => s < 90 ? `hace ${s} s` : s < 5400 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;

function explicacion(estado: Estado, r: Resumen, movimiento: Movimiento) {
  const medidor = r.medidor!;
  if (estado.tipo === "sin-muestra") return "Todavía no hay muestras del vatímetro: el medidor no se mueve.";
  if (estado.tipo === "desactualizado") return "La última muestra tiene más de tres minutos. El medidor no se mueve hasta que llegue una nueva.";
  if (estado.tipo === "quieto") return `El intercambio con EBSA es menor de ${r.vivo.nearZeroW} W: el medidor se muestra detenido.`;
  const pot = `${kw.format(estado.w / 1000)} kW`;
  const mueve = movimiento === "ninguno" ? "" : medidor.tipo === "bidireccional" ? " El ritmo del LED es proporcional a la potencia; no es el de un medidor real." : " La velocidad es proporcional a la potencia; no es la velocidad real del disco.";
  if (estado.tipo === "importa") return `Entran ${pot} desde EBSA: el registro avanza.${mueve}`;
  if (medidor.tipo === "bidireccional") return `Salen ${pot} hacia EBSA: avanza el registro de exportación (2.8.0).${mueve}`;
  if (medidor.exportacion === "retrocede") return `Salen ${pot} hacia EBSA: configuraste que este disco gira hacia atrás.${mueve}`;
  if (medidor.exportacion === "se_detiene") return `Salen ${pot} hacia EBSA: configuraste que el bloqueo antirretorno detiene el disco.`;
  return `Salen ${pot} hacia EBSA. Aún no se ha confirmado si este medidor gira hacia atrás o se detiene, así que no se anima.`;
}

export default function PestanaMedidor({ r, onLecturas, onEquipo }: { r: Resumen; onLecturas: () => void; onEquipo: () => void }) {
  const [movimiento, setMovimiento] = useMovimiento();
  const muestra = r.vivo.sample;
  const edad = useEdad(muestra?.timestamp);
  const fresca = !!muestra && r.vivo.state === "active" && edad != null && edad <= FRESCA_S;
  const estado = estadoDe(muestra, fresca, r.vivo.nearZeroW);
  const medidor = r.medidor;

  const valores = muestra ? {
    importa: muestra.import_power_w, genera: muestra.generation_power_w, consume: muestra.demand_power_w, exporta: muestra.export_power_w,
  } : null;
  const solarEnCasa = valores ? Math.max(0, valores.genera - valores.exporta) : 0;
  const ahora = <>
    <Section title="Ahora mismo" lead="La potencia de la última muestra del vatímetro, en el punto de conexión con EBSA." actions={<Origen id="equipos"/>}>
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">{([
        ["Importación de EBSA", valores?.importa, "var(--color-flow-import)", "Lo que entra de la red. Es lo único que hace avanzar el registro de importación."],
        ["Generación solar", valores?.genera, "var(--color-flow-generation)", "Lo que entregan los paneles por el inversor."],
        ["Consumo del hogar", valores?.consume, "var(--color-flow-demand)", "Generación + importación − exportación."],
        ["Exportación", valores?.exporta, "var(--color-flow-export)", "Lo que sale hacia la red de EBSA."],
      ] as const).map(([label, value, color, what]) => <div key={label} className="unsua-dato medidor-flujo" style={{ ["--medidor-flujo-color" as string]: color }}>
        <dt className="text-label-sm">{label}</dt>
        <dd className="text-title-h6 tabular-nums sm:text-title-h5">{value == null ? "Sin dato" : `${kw.format(value / 1000)} kW`}</dd>
        <dd className="text-paragraph-xs text-text-sub-600">{what}</dd>
      </div>)}</dl>
      {valores && valores.consume > 0 && <p className="max-w-3xl text-paragraph-md text-text-sub-600">
        {valores.importa > 0 && solarEnCasa > 0 ? <>El hogar usa {kw.format(valores.consume / 1000)} kW: {kw.format(solarEnCasa / 1000)} kW solares y {kw.format(valores.importa / 1000)} kW de EBSA. El medidor solo cuenta los {kw.format(valores.importa / 1000)} kW importados.</>
          : valores.importa > 0 ? <>Todo lo que usa el hogar ({kw.format(valores.consume / 1000)} kW) viene de EBSA.</>
          : <>Los paneles cubren todo el consumo del hogar ({kw.format(valores.consume / 1000)} kW){valores.exporta > 0 ? ` y sobran ${kw.format(valores.exporta / 1000)} kW que salen a la red` : ""}.</>}
      </p>}
      {!fresca && muestra && <p className="text-paragraph-sm text-text-sub-600">Son los valores de la última muestra guardada ({fechaHora.format(new Date(muestra.timestamp * 1000))} · Bogotá), no de este momento.</p>}
      {r.vivo.inverter && <p className="text-paragraph-xs text-text-soft-400">El inversor comunicó {r.vivo.inverter.ac_power_w == null ? "sin dato de potencia" : `${kw.format(r.vivo.inverter.ac_power_w / 1000)} kW`} a las {hora.format(new Date(r.vivo.inverter.timestamp * 1000))} · Bogotá{r.vivo.inverter.todayEnergy.value != null ? ` y ${kwh.format(r.vivo.inverter.todayEnergy.value)} kWh generados hoy según su contador diario` : ""}.</p>}
      <Nota title="Cómo funciona un medidor">
        <p><b>Convencional electromecánico.</b> Un disco de aluminio gira impulsado por las bobinas de tensión y corriente; cada vuelta equivale a una fracción fija de kWh (la constante de la placa, por ejemplo 112,5 rev/kWh) y un tren de engranajes mueve los tambores. Si la energía va hacia la red, el par se invierte: sin bloqueo el disco gira hacia atrás y descuenta; con un trinquete antirretorno se detiene. Por eso aquí no se supone nada hasta que lo confirmes.</p>
        <p><b>Bidireccional (electrónico).</b> Mide por separado la energía que entra y la que sale y la acumula en dos registros que solo avanzan: importación activa (código OBIS 1.8.0) y exportación activa (2.8.0). Un LED emite un pulso por cada fracción de kWh (imp/kWh).</p>
        <p><b>Lo que hace UN-SUA.</b> Toma la última lectura física que registraste y le suma la energía importada que midió el vatímetro del SEC-C, una muestra por minuto (potencia × 60 s). Los minutos sin muestra no se completan, así que la estimación puede quedar por debajo de la lectura real. El vatímetro mide el intercambio neto de las tres fases, igual que un medidor trifásico.</p>
        <p>Debajo de {r.vivo.nearZeroW} W el dibujo se detiene: es un umbral de UN-SUA para no mover el medidor con el ruido de la medición, no la corriente de arranque de tu medidor.</p>
      </Nota>
    </Section>
  </>;

  if (!medidor) return <div className="space-y-8">
    <Section title="Configura el medidor" lead="Indica qué medidor tiene la instalación para dibujarlo y calcular su lectura.">
      <p className="max-w-2xl text-paragraph-md text-text-sub-600">Un medidor convencional tiene un solo registro; uno bidireccional separa la energía importada de la exportada. Mientras tanto, los flujos de abajo siguen llegando del vatímetro.</p>
      <div><Button.Root variant="primary" size="small" onClick={onEquipo}>Indicar el medidor</Button.Root></div>
    </Section>
    {ahora}
  </div>;

  const registro = r.registro;
  const { gira } = animacion(medidor, estado);

  return <div className="space-y-8">
    <section className="unsua-card grid gap-8 p-5 sm:p-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center" aria-labelledby="medidor-titulo">
      <div className="space-y-3">
        <div role="img" aria-label={`Medidor ${medidor.tipo}. ${registro?.importacion != null ? `Lectura estimada ${kwh.format(registro.importacion)} kWh.` : "Sin lectura de partida."} ${explicacion(estado, r, movimiento)}`}>
          <MedidorVisual medidor={medidor} importacion={registro?.importacion ?? null} exportacion={registro?.exportacion ?? null} estado={estado} movimiento={movimiento}/>
        </div>
        <p className="text-center text-paragraph-xs text-text-sub-600">{muestra ? <>Movimiento según la muestra de las {hora.format(new Date(muestra.timestamp * 1000))} · Bogotá. Llega una por minuto: no es una medición continua.</> : "Sin muestras del vatímetro."}</p>
      </div>

      <div className="space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="medidor-titulo" className="text-label-md text-text-sub-600">{medidor.tipo === "bidireccional" ? "Registro de importación (1.8.0)" : "Lectura del medidor"}</h2>
            <Origen id="unsua" label="Estimada por UN-SUA"/>
          </div>
          {registro ? <>
            <p className="text-title-h4 tabular-nums">{registro.importacion == null ? "Calculando…" : `${kwh.format(registro.importacion)} kWh`}</p>
            {medidor.tipo === "bidireccional" && <p className="text-label-lg tabular-nums">Exportación (2.8.0): {registro.exportacion == null ? "Sin dato" : `${kwh.format(registro.exportacion)} kWh`}</p>}
            <p className="text-paragraph-sm text-text-sub-600">
              Parte de la lectura física de {kwh.format(registro.desde.importacion_kwh)} kWh ({fechaHora.format(new Date(registro.desde.timestamp * 1000))} · Bogotá){registro.medido.importKwh != null && (registro.medido.importKwh > 0 ? <> y suma {kwhFino.format(registro.medido.importKwh)} kWh importados que midió el vatímetro desde entonces</> : <>; el vatímetro no ha medido importación desde entonces</>)}. <Cobertura medido={registro.medido} vacio="El vatímetro no tiene muestras desde esa lectura."/>
              {registro.medido.coveredMinutes < registro.medido.expectedMinutes && " La lectura real puede ser mayor."}
            </p>
            {registro.alternativa != null && <Alert.Root status="information" size="small"><Alert.Icon as={RiInformationLine}/><p>Hubo exportación desde la lectura física. Si este disco gira hacia atrás, el medidor marcaría {kwh.format(registro.alternativa)} kWh. Confírmalo en <button type="button" className="underline" onClick={onEquipo}>Equipo</button>.</p></Alert.Root>}
          </> : <>
            <p className="text-title-h5 text-text-sub-600">Sin lectura de partida</p>
            <p className="text-paragraph-sm text-text-sub-600">Registra lo que marca el medidor físico. Desde ese momento, UN-SUA suma la energía que mide el vatímetro.</p>
            <div><Button.Root variant="primary" size="small" onClick={onLecturas}><Button.Icon as={RiAddLine}/>Registrar lectura</Button.Root></div>
          </>}
        </div>

        <div className="space-y-3 border-t border-stroke-soft-200 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge.Root size="small" color={fresca ? "green" : "gray"}><Badge.Dot/>{fresca ? "Vatímetro al día" : r.vivo.state === "error" ? "Vatímetro sin lectura válida" : r.vivo.state === "stopped" ? "Captura detenida" : muestra ? "Muestra desactualizada" : "Esperando al vatímetro"}</Badge.Root>
            {muestra && edad != null && <span className="text-paragraph-sm text-text-sub-600">Última muestra {hora.format(new Date(muestra.timestamp * 1000))} · Bogotá · {hace(edad)}</span>}
          </div>
          <p className="text-paragraph-sm text-text-sub-600" aria-live="polite">{explicacion(estado, r, movimiento)}</p>
          {r.vivo.lastAttempt?.error && !fresca && <p className="break-words text-paragraph-xs text-text-soft-400">Último intento: {r.vivo.lastAttempt.error}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-label-sm text-text-sub-600">Movimiento</span>
            <ButtonGroup.Root size="small" aria-label="Movimiento del medidor">{MOVIMIENTOS.map(m => <ButtonGroup.Item key={m.id} aria-pressed={movimiento === m.id} data-state={movimiento === m.id ? "on" : "off"} onClick={() => setMovimiento(m.id)}>{m.label}</ButtonGroup.Item>)}</ButtonGroup.Root>
          </div>
          {gira === null && estado.tipo === "exporta" && medidor.tipo === "convencional" && medidor.exportacion === "sin_confirmar" && <p className="text-paragraph-xs text-text-soft-400">El dibujo queda quieto al exportar hasta que confirmes cómo responde tu medidor.</p>}
        </div>
      </div>
    </section>

    {ahora}
  </div>;
}
