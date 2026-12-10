"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Chart } from "@/ui/chart";
import { RiArrowLeftSLine, RiArrowRightSLine, RiDownloadLine, RiDragMove2Line, RiFullscreenExitLine, RiFullscreenLine, RiImageLine, RiRestartLine, RiTableLine, RiZoomInLine, RiZoomOutLine } from "@remixicon/react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { number } from "./format";

const precise = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 3 });
// El área de trazado empieza después del margen izquierdo y del eje Y.
const MARGIN = { top: 8, right: 12, left: 8, bottom: 0 };
const Y_AXIS = 65;
const PLOT_LEFT = MARGIN.left + Y_AXIS;

export type ChartPoint = { time: number; value: number | null };
/** `slot` 0–3 fija el color (`--color-chart-1` a `--color-chart-4`) y no cambia al quitar otras series. */
export type ChartSeries = { key: string; label: string; unit: string; slot: number; color?: string; dash?: string; width?: number; points: ChartPoint[] };
type View = { start: number; end: number };
type Gesture =
  | { type: "zone"; x0: number; x1: number }
  | { type: "move"; x0: number; view: View }
  | { type: "pinch"; d0: number; view: View; center: number };

/** Color CSS resuelto (rgb) de un valor con tokens, para pintar en un canvas. */
function resolve(property: "color" | "backgroundColor", value: string) {
  const probe = document.createElement("span");
  probe.style[property] = value;
  document.body.append(probe);
  const out = getComputedStyle(probe)[property];
  probe.remove();
  return out;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "grafica";

/**
 * Gráfica de líneas en el tiempo. Las series con la misma unidad comparten
 * gráfica; cada unidad distinta va en su propia gráfica debajo, con el mismo
 * eje de tiempo (nunca dos ejes Y). Los huecos sin lecturas quedan vacíos.
 *
 * Con `zoomable`: arrastrar acerca una zona, pellizcar o Ctrl + rueda acerca,
 * el modo «Mover» o el navegador de abajo desplazan, doble clic restablece.
 * «Agrandar» la lleva a pantalla completa y «Descargar» guarda la vista como
 * imagen o como CSV. Teclado: + − acercan, ← → mueven, 0 restablece.
 */
export default function HistoryChart({ series, timezone, zoomable = false, title = "Gráfica" }: { series: ChartSeries[]; timezone: string; zoomable?: boolean; title?: string }) {
  const chartId = useId();
  const root = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [mode, setMode] = useState<"zone" | "move">("zone");
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [big, setBig] = useState<"no" | "fullscreen" | "overlay">("no");
  const [viewport, setViewport] = useState(800);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const time = new Intl.DateTimeFormat("es-CO", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false });
  const dayTime = new Intl.DateTimeFormat("es-CO", { timeZone: timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const day = new Intl.DateTimeFormat("es-CO", { timeZone: timezone, day: "numeric", month: "short" });
  const fullDate = new Intl.DateTimeFormat("es-CO", { timeZone: timezone, weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const dayKey = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const toDate = (value: unknown) => {
    if (value === null || value === undefined || value === "") return null;
    const date = new Date(Number(value) * 1000);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  // El tooltip siempre lleva la fecha completa: la hora sola no dice de qué día es el dato.
  const formatFull = (value: unknown) => {
    const date = toDate(value);
    return date ? `${fullDate.format(date)} · ${time.format(date)}` : "";
  };

  const base = series[0]?.points ?? [];
  const first = base[0]?.time ?? 0, last = base.at(-1)?.time ?? 0;
  const full = Math.max(last - first, 1);
  const step = base.length > 1 ? full / (base.length - 1) : 60;
  const minSpan = Math.min(full, Math.max(step * 4, 120));
  // La vista siempre cabe en los datos, aunque lleguen lecturas nuevas.
  const clamp = useCallback((v: View | null): View | null => {
    if (!v) return null;
    const span = Math.min(full, Math.max(minSpan, v.end - v.start));
    if (span >= full - 1e-6) return null;
    const start = Math.min(Math.max(v.start, first), last - span);
    return { start, end: start + span };
  }, [first, last, full, minSpan]);
  const current = clamp(view);
  const shown = current ?? { start: first, end: last };
  const span = shown.end - shown.start;
  // Eje X: solo la hora si la vista cabe en un día; si cruza la medianoche, también el día.
  const oneDay = dayKey.format(new Date(shown.start * 1000)) === dayKey.format(new Date(shown.end * 1000));
  const formatTick = (value: unknown) => {
    const date = toDate(value);
    if (!date) return "";
    return oneDay ? time.format(date) : span <= 2 * 86400 ? dayTime.format(date) : day.format(date);
  };
  const zoomed = current != null;
  const stateRef = useRef({ shown, clamp, big });
  stateRef.current = { shown, clamp, big };

  const zoom = useCallback((factor: number, center?: number) => {
    const { shown: s, clamp: c } = stateRef.current;
    const at = center ?? (s.start + s.end) / 2;
    setView(c({ start: at - (at - s.start) * factor, end: at + (s.end - at) * factor }));
  }, []);
  const pan = useCallback((fraction: number) => {
    const { shown: s, clamp: c } = stateRef.current;
    const d = (s.end - s.start) * fraction;
    setView(c({ start: s.start + d, end: s.end + d }));
  }, []);
  const reset = () => { setView(null); setMode("zone"); };
  const plotWidth = () => Math.max(1, (plot.current?.clientWidth ?? 1) - PLOT_LEFT - MARGIN.right);
  const timeAt = (clientX: number) => {
    const rect = plot.current!.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left - PLOT_LEFT) / plotWidth()));
    return shown.start + fraction * span;
  };

  // Pantalla completa: la API del navegador o, si no existe (iPhone), una capa fija.
  useEffect(() => {
    const sync = () => setBig(document.fullscreenElement === root.current ? "fullscreen" : b => b === "fullscreen" ? "no" : b);
    const size = () => setViewport(window.innerHeight);
    size();
    document.addEventListener("fullscreenchange", sync);
    window.addEventListener("resize", size);
    return () => { document.removeEventListener("fullscreenchange", sync); window.removeEventListener("resize", size); };
  }, []);
  const toggleBig = async () => {
    if (big === "fullscreen") { await document.exitFullscreen().catch(() => {}); return; }
    if (big === "overlay") { setBig("no"); return; }
    if (root.current?.requestFullscreen) { try { await root.current.requestFullscreen(); return; } catch { /* sin permiso: capa fija */ } }
    setBig("overlay");
  };
  useEffect(() => {
    if (big !== "overlay") return;
    const close = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setBig("no"); };
    window.addEventListener("keydown", close);
    document.documentElement.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", close); document.documentElement.style.overflow = ""; };
  }, [big]);

  // Rueda: Ctrl/⌘ + rueda (o pellizco del trackpad) acerca; el desplazamiento
  // horizontal mueve. Sin modificador la página sigue desplazándose, salvo agrandada.
  useEffect(() => {
    const el = plot.current;
    if (!zoomable || !el) return;
    const wheel = (e: WheelEvent) => {
      const { shown: s, big: b } = stateRef.current;
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (horizontal && s.end - s.start < full) { e.preventDefault(); pan(e.deltaX / Math.max(1, el.clientWidth - PLOT_LEFT)); return; }
      if (!(e.ctrlKey || e.metaKey || b !== "no") || horizontal) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (e.clientX - rect.left - PLOT_LEFT) / Math.max(1, rect.width - PLOT_LEFT - MARGIN.right)));
      zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), s.start + fraction * (s.end - s.start));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomable, full, pan, zoom]);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!zoomable || (e.pointerType === "mouse" && e.button !== 0)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    const list = [...pointers.current.values()];
    if (list.length === 2) {
      const [a, b] = list;
      setGesture({ type: "pinch", d0: Math.max(1, Math.abs(a.x - b.x)), view: shown, center: timeAt((a.x + b.x) / 2) });
    } else if (list.length === 1) {
      const x = e.clientX - plot.current!.getBoundingClientRect().left;
      setGesture(mode === "move" && zoomed ? { type: "move", x0: e.clientX, view: shown } : { type: "zone", x0: x, x1: x });
    }
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.type === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!b) return;
      const factor = gesture.d0 / Math.max(1, Math.abs(a.x - b.x));
      const v = gesture.view, c = gesture.center;
      setView(clamp({ start: c - (c - v.start) * factor, end: c + (v.end - c) * factor }));
    } else if (gesture.type === "move") {
      const d = -(e.clientX - gesture.x0) / plotWidth() * (gesture.view.end - gesture.view.start);
      setView(clamp({ start: gesture.view.start + d, end: gesture.view.end + d }));
    } else {
      setGesture({ ...gesture, x1: e.clientX - plot.current!.getBoundingClientRect().left });
    }
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (gesture?.type === "zone" && Math.abs(gesture.x1 - gesture.x0) > 10) {
      const left = plot.current!.getBoundingClientRect().left;
      const a = timeAt(left + Math.min(gesture.x0, gesture.x1)), b = timeAt(left + Math.max(gesture.x0, gesture.x1));
      setView(clamp({ start: a, end: b }));
    }
    setGesture(pointers.current.size ? gesture : null);
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "+" || e.key === "=") { e.preventDefault(); zoom(0.6); }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoom(1 / 0.6); }
    else if (e.key === "ArrowLeft" && zoomed) { e.preventDefault(); pan(-0.25); }
    else if (e.key === "ArrowRight" && zoomed) { e.preventDefault(); pan(0.25); }
    else if (e.key === "0") { e.preventDefault(); reset(); }
  };

  const groups: { unit: string; series: ChartSeries[] }[] = [];
  for (const item of series) {
    const group = groups.find(g => g.unit === item.unit);
    if (group) group.series.push(item); else groups.push({ unit: item.unit, series: [item] });
  }
  const many = groups.length > 1;
  // Un punto más a cada lado para que las líneas lleguen al borde de la vista.
  const from = Math.max(0, base.findIndex(p => p.time >= shown.start) - 1);
  const toIndex = base.findIndex(p => p.time > shown.end);
  const to = toIndex < 0 ? base.length : Math.min(base.length, toIndex + 1);
  const color = (item: ChartSeries) => item.color ?? `var(--color-chart-${item.slot + 1})`;
  const height = (index: number) => {
    if (big === "no") return undefined;
    const room = Math.max(280, viewport - 150 - groups.length * 28);
    return many ? Math.round(room * (index === 0 ? 1.4 : 1) / (groups.length + 0.4)) : room;
  };
  const rangeText = `${dayTime.format(new Date(shown.start * 1000))} – ${dayTime.format(new Date(shown.end * 1000))}`;

  const exportCsv = () => {
    const cols = series.map(s => `"${`${s.label}${s.unit ? ` (${s.unit})` : ""}`.replaceAll('"', '""')}"`);
    const local = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const lines = [["timestamp_utc", "hora_bogota", ...cols].join(",")];
    for (let i = 0; i < base.length; i++) {
      const t = base[i].time;
      if (t < shown.start || t > shown.end) continue;
      lines.push([new Date(t * 1000).toISOString(), local.format(new Date(t * 1000)), ...series.map(s => s.points[i]?.value ?? "")].join(","));
    }
    save(new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" }), `unsua-${slug(title)}.csv`);
  };
  const exportPng = async () => {
    const svgs = [...(plot.current?.querySelectorAll<SVGSVGElement>("svg.recharts-surface") ?? [])];
    if (!svgs.length) return;
    const bg = resolve("backgroundColor", "var(--color-bg-white-0)"), ink = resolve("color", "var(--color-text-strong-950)"), soft = resolve("color", "var(--color-text-sub-600)");
    const width = Math.max(...svgs.map(s => s.clientWidth));
    const font = getComputedStyle(document.body).fontFamily;
    // Leyenda en una fila que se parte solo cuando no cabe.
    const measure = document.createElement("canvas").getContext("2d")!;
    measure.font = `12px ${font}`;
    const legend: { s: ChartSeries; x: number; row: number }[] = [];
    let lx = 8, row = 0;
    for (const s of series) {
      const w = 26 + measure.measureText(`${s.label}${s.unit ? ` · ${s.unit}` : ""}`).width + 20;
      if (lx + w > width - 8 && lx > 8) { lx = 8; row++; }
      legend.push({ s, x: lx, row }); lx += w;
    }
    const header = 64 + (row + 1) * 22;
    const total = header + svgs.reduce((h, s) => h + s.clientHeight + 16, 0) + 8;
    const canvas = Object.assign(document.createElement("canvas"), { width: width * 2, height: total * 2 });
    const ctx = canvas.getContext("2d")!;
    ctx.scale(2, 2);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, width, total);
    ctx.fillStyle = ink; ctx.font = `600 16px ${font}`; ctx.fillText(title, 8, 24);
    ctx.fillStyle = soft; ctx.font = `12px ${font}`; ctx.fillText(`${rangeText} · ${timezone === "America/Bogota" ? "Bogotá" : timezone}`, 8, 44);
    legend.forEach(({ s, x, row: r }) => {
      const y = 64 + r * 22;
      ctx.strokeStyle = resolve("color", color(s)); ctx.lineWidth = 3; ctx.setLineDash(s.dash ? s.dash.split(" ").map(Number) : []);
      ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 18, y - 4); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = ink; ctx.fillText(`${s.label}${s.unit ? ` · ${s.unit}` : ""}`, x + 26, y);
    });
    let y = header;
    for (const svg of svgs) {
      // Copia con los estilos calculados: fuera de la página los tokens no se resuelven.
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.querySelectorAll(".recharts-tooltip-cursor, .recharts-active-dot").forEach(n => n.remove());
      const source = [svg, ...svg.querySelectorAll("*")], copy = [clone, ...clone.querySelectorAll("*")];
      source.forEach((node, i) => {
        const target = copy[i] as SVGElement | undefined;
        if (!target) return;
        const cs = getComputedStyle(node);
        for (const p of ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "font-size", "font-family", "font-weight"]) target.style.setProperty(p, cs.getPropertyValue(p));
      });
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(svg.clientWidth)); clone.setAttribute("height", String(svg.clientHeight));
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
      const img = new Image();
      await new Promise<void>(ok => { img.onload = () => ok(); img.onerror = () => ok(); img.src = url; });
      ctx.drawImage(img, 0, y, svg.clientWidth, svg.clientHeight);
      URL.revokeObjectURL(url);
      y += svg.clientHeight + 16;
    }
    canvas.toBlob(blob => blob && save(blob, `unsua-${slug(title)}.png`), "image/png");
  };

  const zone = gesture?.type === "zone" && Math.abs(gesture.x1 - gesture.x0) > 4 ? gesture : null;
  const button = "unsua-grafica-boton";

  return <div ref={root} className={`unsua-grafica space-y-3 ${big !== "no" ? "unsua-grafica-grande" : ""} ${big === "overlay" ? "unsua-grafica-capa" : ""}`}>
    {zoomable && <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-paragraph-xs text-text-sub-600">
        {big !== "no" && <span className="text-label-sm text-text-strong-950">{title}</span>}
        {zoomed
          ? <><span className="tabular-nums text-text-strong-950">{rangeText}</span><button type="button" className="unsua-grafica-enlace" onClick={reset}><RiRestartLine className="size-3.5" aria-hidden="true"/>Ver todo</button></>
          : <span className="unsua-grafica-pista" aria-hidden="true"/>}
      </div>
      <div className="flex items-center gap-1" role="toolbar" aria-label={`Controles de ${title}`}>
        {zoomed && <>
          <button type="button" className={button} aria-pressed={mode === "move"} onClick={() => setMode(m => m === "move" ? "zone" : "move")} aria-label="Mover arrastrando" title="Mover arrastrando"><RiDragMove2Line aria-hidden="true"/></button>
          <button type="button" className={button} onClick={() => pan(-0.5)} aria-label="Ver antes" title="Ver antes"><RiArrowLeftSLine aria-hidden="true"/></button>
          <button type="button" className={button} onClick={() => pan(0.5)} aria-label="Ver después" title="Ver después"><RiArrowRightSLine aria-hidden="true"/></button>
          <span className="mx-0.5 h-5 w-px bg-stroke-soft-200" aria-hidden="true"/>
        </>}
        <button type="button" className={button} onClick={() => zoom(1 / 0.6)} disabled={!zoomed} aria-label="Alejar" title="Alejar (−)"><RiZoomOutLine aria-hidden="true"/></button>
        <button type="button" className={button} onClick={() => zoom(0.6)} disabled={span <= minSpan + 1} aria-label="Acercar" title="Acercar (+)"><RiZoomInLine aria-hidden="true"/></button>
        <button type="button" className={button} onClick={toggleBig} aria-label={big === "no" ? "Agrandar" : "Salir de pantalla completa"} title={big === "no" ? "Agrandar" : "Salir (Esc)"}>{big === "no" ? <RiFullscreenLine aria-hidden="true"/> : <RiFullscreenExitLine aria-hidden="true"/>}</button>
        <details className="unsua-grafica-menu">
          <summary className={button} aria-label="Descargar" title="Descargar"><RiDownloadLine aria-hidden="true"/></summary>
          <div className="unsua-grafica-menu-lista" role="menu">
            <button type="button" role="menuitem" onClick={e => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; void exportPng(); }}><RiImageLine aria-hidden="true"/>Imagen (PNG)</button>
            <button type="button" role="menuitem" onClick={e => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; exportCsv(); }}><RiTableLine aria-hidden="true"/>Datos de esta vista (CSV)</button>
          </div>
        </details>
      </div>
    </div>}

    <div ref={plot} className={`relative space-y-5 ${zoomable ? `unsua-grafica-lienzo ${mode === "move" && zoomed ? "unsua-grafica-mover" : ""}` : ""}`}
      tabIndex={zoomable ? 0 : undefined} aria-label={zoomable ? `${title}. Arrastra para acercar una zona, doble clic para ver todo. Teclas: + y − acercan, flechas mueven, 0 restablece.` : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={zoomable ? reset : undefined} onKeyDown={zoomable ? keys : undefined}>
      {groups.map((group, index) => {
        const rows = base.slice(from, to).map((point, k) => {
          const i = from + k;
          const row: Record<string, number | null> = { time: point.time };
          for (const item of group.series) row[`s${item.slot}`] = item.points[i]?.value ?? null;
          return row;
        });
        const config = Object.fromEntries(group.series.map(item => [`s${item.slot}`, { label: `${item.label}${item.unit ? ` · ${item.unit}` : ""}`, color: color(item) }]));
        const fixed = height(index);
        const size = fixed ? "" : !many ? "h-72 sm:h-80" : index === 0 ? "h-60 sm:h-64" : "h-44 sm:h-48";
        const names = group.series.map(item => item.label).join(", ");
        return <figure key={group.unit || "sin-unidad"} className="space-y-2">
          {(many || group.series.length > 1) && <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-paragraph-xs text-text-sub-600">
            {many && <span className="text-label-xs text-text-strong-950">{group.unit || "Sin unidad"}</span>}
            {group.series.map(item => <span key={item.key} className="inline-flex items-center gap-1.5"><svg width="20" height="6" aria-hidden="true"><line x1="0" x2="20" y1="3" y2="3" stroke={color(item)} strokeWidth="2" strokeDasharray={item.dash}/></svg>{item.label}</span>)}
          </figcaption>}
          <div role="img" aria-label={`${names}${group.unit ? `, ${group.unit}` : ""}. Lecturas históricas con intervalos vacíos conservados.`}>
            <Chart.Container config={config} className={`${size} w-full aspect-auto`} style={fixed ? { height: fixed } : undefined}>
              <LineChart accessibilityLayer data={rows} syncId={chartId} margin={MARGIN}>
                <CartesianGrid vertical={false} stroke="var(--color-stroke-soft-200)"/>
                <XAxis dataKey="time" type="number" domain={[shown.start, shown.end]} allowDataOverflow tickFormatter={formatTick} tickLine={false} axisLine={false} minTickGap={oneDay ? 35 : 48}/>
                <YAxis width={Y_AXIS} tickFormatter={v => number.format(Number(v))} tickLine={false} axisLine={false}/>
                {!gesture && <Chart.Tooltip content={({ active, payload, label }) => <Chart.TooltipContent active={active} payload={payload?.map(item => ({ dataKey: String(item.dataKey), name: String(item.name), value: typeof item.value === "number" ? item.value : undefined, color: item.color }))} labelFormatter={() => formatFull(label)} indicator="line" formatter={(value, name) => {
                  const item = group.series.find(s => `s${s.slot}` === name);
                  return <><svg width="20" height="10" aria-hidden="true"><line x1="0" x2="20" y1="5" y2="5" stroke={item ? color(item) : `var(--color-${name})`} strokeWidth="2" strokeDasharray={item?.dash}/></svg><div className="flex flex-1 items-center justify-between gap-4"><span className="text-text-sub-600">{item?.label ?? name}</span><span className="whitespace-nowrap tabular-nums text-text-strong-950">{value == null ? "Sin dato" : precise.format(Number(value))}{item?.unit ? ` ${item.unit}` : ""}</span></div></>;
                }}/>}/>}
                {[...group.series].sort((a,b) => (b.width ?? 2)-(a.width ?? 2)).map(item => <Line key={item.key} type="linear" dataKey={`s${item.slot}`} name={`s${item.slot}`} stroke={`var(--color-s${item.slot})`} strokeWidth={item.width ?? 2} strokeDasharray={item.dash} dot={span < full * 0.5 || rows.length < 200 ? { r: 1.5 } : false} connectNulls={false} isAnimationActive={false}/>)}
              </LineChart>
            </Chart.Container>
          </div>
        </figure>;
      })}
      {zone && <span className="unsua-grafica-zona" style={{ left: Math.min(zone.x0, zone.x1), width: Math.abs(zone.x1 - zone.x0) }} aria-hidden="true"/>}
    </div>

    {zoomable && zoomed && <Navigator first={first} full={full} view={shown} onMove={start => setView(clamp({ start, end: start + span }))}/>}
  </div>;
}

/** Barra con todo el periodo y la ventana visible: arrastrarla o tocar la barra mueve la vista. */
function Navigator({ first, full, view, onMove }: { first: number; full: number; view: View; onMove: (start: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; start: number } | null>(null);
  const span = view.end - view.start;
  const seconds = (dx: number) => dx / Math.max(1, track.current?.clientWidth ?? 1) * full;
  return <div ref={track} className="unsua-grafica-navegador" aria-hidden="true"
    onPointerDown={e => {
      const rect = track.current!.getBoundingClientRect();
      const at = first + (e.clientX - rect.left) / rect.width * full;
      if (at < view.start || at > view.end) onMove(at - span / 2);
      drag.current = { x0: e.clientX, start: at < view.start || at > view.end ? at - span / 2 : view.start };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => { if (drag.current) onMove(drag.current.start + seconds(e.clientX - drag.current.x0)); }}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
    <span style={{ left: `${(view.start - first) / full * 100}%`, width: `${Math.max(2, span / full * 100)}%` }}/>
  </div>;
}
