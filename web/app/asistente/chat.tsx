"use client";

import { Button, FancyButton } from "@/ui";
import { RiAddLine, RiBillLine, RiCheckLine, RiCloseLine, RiDatabase2Line, RiFileList3Line, RiFlashlightLine, RiInformationLine, RiLineChartLine, RiPlugLine, RiPulseLine, RiRefreshLine, RiSendPlaneLine, RiShieldCheckLine, RiSparklingLine, RiStackLine, RiTimeLine } from "@remixicon/react";
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { Mascota, type EstadoMascota } from "../components/mascota";
import Evidencia, { ofertaGrafica, type Herramienta } from "./evidencia";
import { buscar, CHIPS, corto, pideGrafica, siguientes, type Resultado, type Tema } from "./sugerencias";
import "./asistente.css";

type Mensaje = { id: string; rol: "user" | "assistant"; texto: string; hora?: string; herramientas?: Herramienta[]; traza?: string; ms?: number; error?: boolean; pregunta?: string; nuevo?: boolean; grafica?: boolean };
type Estado = { available: boolean; message: string; model?: string; provider?: string };

const LIMITE = 1500;
const CLAVE_CHAT = "unsua-asistente-chat";
const CLAVE_RECIENTES = "unsua-asistente-recientes";
const ICONOS: Record<Tema | "reciente", ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>> = { reciente: RiTimeLine, ahora: RiPulseLine, energia: RiFlashlightLine, historico: RiLineChartLine, comparar: RiStackLine, vatimetro: RiPlugLine, factura: RiBillLine, estado: RiShieldCheckLine };

/** Saludo según la hora de Bogotá. */
function saludo() {
  const h = Number(new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
}

const leer = <T,>(almacen: "local" | "session", clave: string, defecto: T): T => {
  try { const v = (almacen === "local" ? localStorage : sessionStorage).getItem(clave); return v ? JSON.parse(v) as T : defecto; } catch { return defecto; }
};
const guardar = (almacen: "local" | "session", clave: string, valor: unknown) => {
  try { (almacen === "local" ? localStorage : sessionStorage).setItem(clave, JSON.stringify(valor)); } catch { /* sin almacenamiento: la conversación vive solo en esta vista */ }
};

function usarMovimientoReducido() {
  const [reducido, setReducido] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => setReducido(m.matches);
    f(); m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return reducido;
}

/** Resalta las cifras con unidad dentro de la respuesta. */
const CIFRA = /(-?\d[\d.,]*\s?(?:kWh|kW|W|°C|%|V|A|Hz|h|min|muestras|lecturas)(?![\p{L}]))/gu;
function ConCifras({ texto }: { texto: string }) {
  return <>{texto.split(CIFRA).map((parte, i) => i % 2 ? <strong key={i} className="asis-cifra">{parte}</strong> : <Fragment key={i}>{parte}</Fragment>)}</>;
}

/** Escribe la respuesta palabra por palabra; al terminar muestra las gráficas. */
function Revelar({ texto, animar, onFin }: { texto: string; animar: boolean; onFin: () => void }) {
  const tokens = useMemo(() => texto.split(/(\s+)/), [texto]);
  const [n, setN] = useState(animar ? 0 : tokens.length);
  const fin = useRef(onFin); fin.current = onFin;
  useEffect(() => {
    if (!animar) { setN(tokens.length); fin.current(); return; }
    const paso = Math.max(1, Math.ceil(tokens.length / 45));
    const t = setInterval(() => setN(x => { const y = Math.min(tokens.length, x + paso); if (y >= tokens.length) { clearInterval(t); queueMicrotask(() => fin.current()); } return y; }), 22);
    return () => clearInterval(t);
  }, [animar, tokens]);
  const escribiendo = n < tokens.length;
  return <p className="whitespace-pre-wrap break-words text-paragraph-md text-text-strong-950">
    <span className="sr-only">{texto}</span>
    <span aria-hidden="true"><ConCifras texto={tokens.slice(0, n).join("")}/>{escribiendo && <span className="asis-cursor"/>}</span>
  </p>;
}

function Marcado({ texto, marcas }: { texto: string; marcas: [number, number][] }) {
  const partes: ReactNode[] = []; let i = 0;
  marcas.forEach(([a, b], k) => { if (a > i) partes.push(texto.slice(i, a)); partes.push(<mark key={k}>{texto.slice(a, b)}</mark>); i = b; });
  partes.push(texto.slice(i));
  return <>{partes}</>;
}

function Pensando({ desde }: { desde: number }) {
  const [s, setS] = useState(0);
  useEffect(() => { const t = setInterval(() => setS(Math.floor((Date.now() - desde) / 1000)), 250); return () => clearInterval(t); }, [desde]);
  return <div role="status" className="asis-fila asis-fila-pensando asis-entra">
    <span className="asis-avatar" aria-hidden="true"><Mascota estado="pensando" size={30}/></span>
    <div className="asis-burbuja asis-burbuja-ia w-full max-w-md space-y-2.5">
      <p className="flex items-center gap-2 text-paragraph-sm text-text-sub-600"><span className="asis-puntos" aria-hidden="true"><i/><i/><i/></span>Consultando{s >= 3 ? ` · ${s} s` : "…"}</p>
      <div className="space-y-2" aria-hidden="true"><span className="asis-brillo w-11/12"/><span className="asis-brillo w-7/12"/></div>
    </div>
  </div>;
}

export default function AsistenteChat() {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [estado, setEstado] = useState<Estado | null>(null);
  const [recientes, setRecientes] = useState<string[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const [revelados, setRevelados] = useState<Set<string>>(new Set());
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [cargado, setCargado] = useState(false);
  // La gráfica no gasta tokens: se dibuja con los resultados que ya llegaron.
  const verGrafica = (id: string, ver: boolean) => {
    setMensajes(ms => ms.map(m => m.id === id ? { ...m, grafica: ver } : m));
    if (ver) setAbiertas(s => new Set(s).add(id));
  };
  const [copiado, setCopiado] = useState<string | null>(null);
  const reducido = usarMovimientoReducido();
  const registro = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const control = useRef<AbortController | null>(null);
  const listaId = useId();

  useEffect(() => {
    setMensajes(leer<Mensaje[]>("session", CLAVE_CHAT, []));
    setRecientes(leer<string[]>("local", CLAVE_RECIENTES, []));
    setCargado(true);
    const abort = new AbortController();
    fetch("/api/chat", { signal: abort.signal, cache: "no-store" }).then(r => r.json()).then(setEstado).catch(() => {});
    return () => { abort.abort(); control.current?.abort(); };
  }, []);
  // No guardar antes de leer: así el primer render (vacío) no borra la conversación guardada.
  useEffect(() => { if (cargado) guardar("session", CLAVE_CHAT, mensajes.slice(-30).map(({ nuevo: _nuevo, ...m }) => m)); }, [mensajes, cargado]);
  // Sigue el final de la conversación mientras crece (texto, gráficas), salvo si la persona subió a leer.
  const pegado = useRef(true);
  // Con la pantalla de inicio se queda arriba, para leer el saludo.
  const alFinal = (r: HTMLDivElement) => { r.scrollTop = r.querySelector(".asis-vacio") ? 0 : r.scrollHeight; };
  const bajar = useCallback(() => requestAnimationFrame(() => { if (registro.current) alFinal(registro.current); }), []);
  useEffect(() => { pegado.current = true; bajar(); }, [mensajes.length, ocupado, bajar]);
  useEffect(() => {
    const r = registro.current;
    if (!r) return;
    const o = new ResizeObserver(() => { if (pegado.current) alFinal(r); });
    for (const hijo of r.children) o.observe(hijo);
    const m = new MutationObserver(() => { o.disconnect(); for (const hijo of r.children) o.observe(hijo); if (pegado.current) alFinal(r); });
    m.observe(r, { childList: true });
    return () => { o.disconnect(); m.disconnect(); };
  }, []);
  useEffect(() => {
    const atajo = (e: globalThis.KeyboardEvent) => { if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); campo.current?.focus(); } };
    window.addEventListener("keydown", atajo);
    return () => window.removeEventListener("keydown", atajo);
  }, []);
  useEffect(() => { const c = campo.current; if (c) { c.style.height = "auto"; c.style.height = `${Math.min(c.scrollHeight, 168)}px`; } }, [texto]);

  const opciones: Resultado[] = useMemo(() => {
    if (texto.trim()) return buscar(texto, recientes, 6);
    return recientes.slice(0, 5).map(t => ({ texto: t, tema: "reciente" as const, marcas: [] }));
  }, [texto, recientes]);
  const mostrar = abierto && ocupado == null && opciones.length > 0;
  useEffect(() => setActivo(-1), [texto]);

  const preguntar = async (pregunta: string) => {
    const q = pregunta.trim().slice(0, LIMITE);
    if (!q || ocupado != null) return;
    setAbierto(false); setTexto("");
    // Solo turnos completos (pregunta y respuesta sin error), como exige el servidor.
    const pares: { role: "user" | "assistant"; text: string }[] = [];
    for (let i = 0; i < mensajes.length - 1; i++) {
      const a = mensajes[i], b = mensajes[i + 1];
      if (a.rol === "user" && b.rol === "assistant" && !b.error) { pares.push({ role: "user", text: a.texto }, { role: "assistant", text: b.texto }); i++; }
    }
    const yo: Mensaje = { id: crypto.randomUUID(), rol: "user", texto: q };
    setMensajes(ms => [...ms.filter(m => !m.error), yo]);
    const nuevos = [q, ...recientes.filter(r => r !== q)].slice(0, 20);
    setRecientes(nuevos); guardar("local", CLAVE_RECIENTES, nuevos);
    setOcupado(Date.now());
    const abort = new AbortController(); control.current = abort;
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, signal: abort.signal,
        body: JSON.stringify({ question: q, source: "saj", days: 1, history: pares.slice(-20) }) });
      const res = await r.json();
      if (!r.ok) throw new Error(res.error ?? "No se pudo consultar el asistente");
      setMensajes(ms => [...ms, { id: crypto.randomUUID(), rol: "assistant", texto: res.answer, hora: res.queriedAt, herramientas: res.tools, traza: res.traceId, ms: res.latencyMs, nuevo: true, grafica: pideGrafica(q) }]);
      setEstado(e => ({ ...e, available: true, message: "Agente listo", model: res.model ?? e?.model, provider: res.provider ?? e?.provider }));
    } catch (err) {
      if (!abort.signal.aborted) setMensajes(ms => [...ms, { id: crypto.randomUUID(), rol: "assistant", texto: err instanceof Error ? err.message : "Error al consultar el asistente", error: true, pregunta: q }]);
    } finally {
      if (control.current === abort) { setOcupado(null); control.current = null; }
      requestAnimationFrame(() => campo.current?.focus({ preventScroll: true }));
    }
  };
  const detener = () => {
    control.current?.abort(); control.current = null; setOcupado(null);
    setMensajes(ms => [...ms, { id: crypto.randomUUID(), rol: "assistant", texto: "Detuviste la consulta. Si el asistente aún la estaba resolviendo, espera unos segundos antes de preguntar otra vez.", error: true, pregunta: ms.at(-1)?.texto }]);
  };
  const nueva = () => { control.current?.abort(); setOcupado(null); setMensajes([]); setRevelados(new Set()); campo.current?.focus(); };
  const copiar = async (m: Mensaje) => { try { await navigator.clipboard.writeText(m.texto); setCopiado(m.id); setTimeout(() => setCopiado(c => c === m.id ? null : c), 1600); } catch { /* sin portapapeles */ } };

  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (!abierto && e.key === "ArrowDown" && opciones.length) { e.preventDefault(); setAbierto(true); return; }
    if (mostrar && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActivo(a => { const n = opciones.length; return e.key === "ArrowDown" ? (a + 1) % n : (a <= 0 ? n - 1 : a - 1); });
      return;
    }
    if (mostrar && e.key === "Tab" && !e.shiftKey && (activo >= 0 || opciones.length)) { e.preventDefault(); setTexto(opciones[Math.max(activo, 0)].texto); setAbierto(false); return; }
    if (e.key === "Escape" && mostrar) { e.preventDefault(); setAbierto(false); return; }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); preguntar(mostrar && activo >= 0 ? opciones[activo].texto : texto); }
  };

  const hechas = mensajes.filter(m => m.rol === "user").map(m => m.texto);
  const ultimaIa = [...mensajes].reverse().find(m => m.rol === "assistant" && !m.error);
  const sugeridas = ultimaIa && ocupado == null && mensajes.at(-1)?.id === ultimaIa.id && revelados.has(ultimaIa.id) ? siguientes(ultimaIa.herramientas ?? [], hechas) : [];
  const disponible = estado?.available;
  const oferta = (m: Mensaje) => m.herramientas?.length ? ofertaGrafica(m.herramientas) : null;

  // El sol acompaña la conversación: escucha mientras escribes, piensa mientras consulta,
  // responde mientras aparece el texto y se ilumina una vez al terminar.
  const respondiendo = mensajes.some(m => m.nuevo && !m.error && !revelados.has(m.id));
  const animo: EstadoMascota = disponible === false ? "error" : ocupado != null ? "pensando" : respondiendo ? "respondiendo" : texto.trim() ? "escuchando" : ultimaIa?.nuevo && mensajes.at(-1)?.id === ultimaIa.id ? "listo" : "reposo";
  const animoDe = (m: Mensaje): EstadoMascota => m.error ? (m.id === mensajes.at(-1)?.id ? "error" : "reposo")
    : m.nuevo && !revelados.has(m.id) ? "respondiendo" : m.nuevo && m.id === ultimaIa?.id ? "listo" : "reposo";
  const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false });

  return <section aria-labelledby="asis-titulo" className="unsua-card asis-marco">
    <header className="asis-cabecera">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="asis-avatar" aria-hidden="true"><Mascota estado={animo} size={32}/></span>
        <div className="min-w-0">
          <h1 id="asis-titulo" className="text-label-md text-text-strong-950">Asistente UN-SUA</h1>
          <p role="status" className="flex items-center gap-1.5 truncate text-paragraph-xs text-text-sub-600">
            <span className={`asis-punto ${estado == null ? "" : disponible ? "asis-punto-ok" : "asis-punto-mal"}`} aria-hidden="true"/>
            {estado == null ? "Conectando…" : disponible ? "En línea" : estado.message}
          </p>
        </div>
      </div>
      <details className="asis-info">
        <summary className="asis-boton-icono" aria-label="Sobre el asistente" title="Sobre el asistente"><RiInformationLine className="size-[1.125rem]"/></summary>
        <div className="asis-info-panel">
          <p>Responde con las mediciones guardadas del inversor SAJ y del vatímetro. No controla equipos ni diagnostica fallas.</p>
          {estado?.provider === "OpenAI" && <p>Las preguntas y las mediciones que consulta se envían a OpenAI ({estado.model}). También van las cifras de las facturas y de las lecturas del medidor, pero no los datos personales (nombre, dirección, cuenta, documento, serie del medidor ni notas).</p>}
          <p>Escribe «gráfica» en la pregunta para verla de una vez. La tecla / enfoca el campo.</p>
        </div>
      </details>
      {!!mensajes.length && <Button.Root variant="basic" size="xsmall" onClick={nueva} aria-label="Nueva conversación" title="Nueva conversación"><Button.Icon as={RiAddLine}/><span className="hidden sm:inline">Nueva</span></Button.Root>}
    </header>

    <div ref={registro} role="log" aria-live="polite" aria-label="Conversación con el asistente" className="asis-registro" onScroll={e => { const r = e.currentTarget; pegado.current = r.scrollHeight - r.scrollTop - r.clientHeight < 80; }}>
      {cargado && !mensajes.length && ocupado == null && <div className="asis-vacio asis-entra">
        <div className="asis-halo" aria-hidden="true"><Mascota estado={texto.trim() ? "escuchando" : "reposo"} size={96}/></div>
        <h2 className="text-title-h5 text-balance text-text-strong-950">{saludo()}</h2>
        <p className="text-paragraph-lg text-text-sub-600">¿Qué quieres saber de la planta solar?</p>
        <div className="asis-chips" aria-label="Preguntas sugeridas">
          {CHIPS.map((c, i) => { const Icono = ICONOS[c.tema]; return <button key={c.texto} type="button" className="asis-chip-sug" style={{ animationDelay: `${150 + i * 50}ms` }} onClick={() => preguntar(c.texto)} disabled={disponible === false} title={c.texto}>
            <Icono className="size-3.5 text-primary-base" aria-hidden/>{corto(c.texto)}
          </button>; })}
        </div>
      </div>}

      {mensajes.map(m => m.rol === "user"
        ? <div key={m.id} className="asis-fila asis-fila-yo asis-entra"><p className="asis-burbuja asis-burbuja-yo">{m.texto}</p></div>
        : <div key={m.id} className="asis-fila asis-entra">
          <span className="asis-avatar" aria-hidden="true"><Mascota estado={animoDe(m)} quieta={animoDe(m) === "reposo"} size={30}/></span>
          <article className={`asis-burbuja asis-burbuja-ia min-w-0 flex-1 space-y-3 ${m.error ? "asis-burbuja-error" : ""}`}>
            {m.error ? <>
              <p className="text-paragraph-md">{m.texto}</p>
              {m.pregunta && <Button.Root variant="basic" size="xsmall" onClick={() => preguntar(m.pregunta!)} disabled={ocupado != null}><Button.Icon as={RiRefreshLine}/>Reintentar</Button.Root>}
            </> : <>
              <Revelar texto={m.texto} animar={!!m.nuevo && !reducido} onFin={() => setRevelados(s => s.has(m.id) ? s : new Set(s).add(m.id))}/>
              {(revelados.has(m.id) || !m.nuevo) && oferta(m) && (m.grafica
                ? <div className={reducido ? "" : "asis-aparece"}><Evidencia herramientas={m.herramientas!} consultada={m.hora} animar={(!!m.nuevo || abiertas.has(m.id)) && !reducido}/></div>
                : <button type="button" className={`asis-ver-grafica ${reducido ? "" : "asis-aparece"}`} onClick={() => verGrafica(m.id, true)}>
                  <RiLineChartLine className="size-4 shrink-0 text-primary-base" aria-hidden="true"/>
                  <span className="shrink-0">Ver en gráfica</span>
                  <span className="truncate text-text-soft-400">· {oferta(m)}</span>
                </button>)}
              <footer className="asis-meta">
                {m.hora && <span>{hora(m.hora)}</span>}
                {m.grafica && oferta(m) && <button type="button" className="asis-accion" onClick={() => verGrafica(m.id, false)}><RiCloseLine className="size-3.5"/>Ocultar gráfica</button>}
                <button type="button" className="asis-accion" onClick={() => copiar(m)} aria-label="Copiar la respuesta">{copiado === m.id ? <><RiCheckLine className="size-3.5"/>Copiada</> : <><RiFileList3Line className="size-3.5"/>Copiar</>}</button>
                {!!m.herramientas?.length && <details className="asis-datos">
                  <summary className="asis-accion"><RiDatabase2Line className="size-3.5"/>Datos</summary>
                  {m.herramientas.map((h, i) => <div key={i} className="mt-3 space-y-1.5"><p className="text-label-xs text-text-strong-950">{h.name}</p><pre className="max-h-60 overflow-auto rounded-lg bg-bg-weak-50 p-3 text-paragraph-xs">{JSON.stringify({ arguments: h.arguments, result: h.result }, null, 2)}</pre></div>)}
                  {m.traza && <p className="mt-2 text-paragraph-xs text-text-soft-400">Traza {m.traza.slice(0, 8)}{m.ms != null ? ` · ${(m.ms / 1000).toFixed(1)} s` : ""}</p>}
                </details>}
              </footer>
            </>}
          </article>
        </div>)}

      {ocupado != null && <Pensando desde={ocupado}/>}
      {!!sugeridas.length && <div className="asis-seguir asis-entra" aria-label="Preguntas para seguir">
        {sugeridas.map((s, i) => <button key={s} type="button" className="asis-chip-sug" style={{ animationDelay: `${i * 60}ms` }} onClick={() => preguntar(s)} title={s}><RiSparklingLine className="size-3.5 text-primary-base" aria-hidden/>{corto(s)}</button>)}
      </div>}
    </div>

    <form className="asis-redactar" onSubmit={e => { e.preventDefault(); preguntar(texto); }}>
      <div className="asis-redactar-dentro">
        {mostrar && <div className="asis-sugerencias" role="listbox" id={listaId} aria-label={texto.trim() ? "Sugerencias" : "Preguntas recientes"}>
          {opciones.map((o, i) => { const Icono = ICONOS[o.tema]; return <div key={o.texto} id={`${listaId}-${i}`} role="option" aria-selected={i === activo} className="asis-opcion" onPointerDown={e => e.preventDefault()} onPointerMove={() => setActivo(i)} onClick={() => preguntar(o.texto)}>
            <Icono className="size-4 shrink-0 text-text-soft-400"/>
            <span className="min-w-0 flex-1 truncate"><Marcado texto={o.texto} marcas={o.marcas}/></span>
          </div>; })}
        </div>}
        <div className={`asis-campo ${ocupado != null ? "asis-campo-ocupado" : ""}`}>
          <label htmlFor="asis-pregunta" className="sr-only">Tu pregunta</label>
          <textarea ref={campo} id="asis-pregunta" rows={1} value={texto} maxLength={LIMITE} placeholder={disponible === false ? "El asistente no está disponible" : ocupado != null ? "Consultando…" : "Pregunta sobre la planta solar…"}
            onChange={e => { setTexto(e.target.value); setAbierto(true); }} onPointerDown={() => setAbierto(true)} onBlur={() => setAbierto(false)} onKeyDown={teclas}
            role="combobox" aria-expanded={mostrar} aria-controls={listaId} aria-autocomplete="list" aria-activedescendant={mostrar && activo >= 0 ? `${listaId}-${activo}` : undefined}/>
          {ocupado != null
            ? <Button.Root type="button" variant="basic" size="small" onClick={detener} aria-label="Detener la consulta"><Button.Icon as={RiCloseLine}/>Detener</Button.Root>
            : <FancyButton.Root type="submit" size="small" disabled={!texto.trim()} aria-label="Enviar pregunta"><FancyButton.Icon as={RiSendPlaneLine}/></FancyButton.Root>}
        </div>
        {texto.length > LIMITE - 300 && <p className="px-1 text-right text-paragraph-xs tabular-nums text-text-soft-400">{texto.length} / {LIMITE}</p>}
      </div>
    </form>
  </section>;
}
