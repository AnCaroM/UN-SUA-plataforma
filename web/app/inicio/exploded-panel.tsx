"use client";

import { useEffect, useRef, useState } from "react";

// Capas de un módulo fotovoltaico, de arriba abajo. El orden es el del armado.
const capas = [
  { key: "marco", nombre: "Marco de aluminio", texto: "Da rigidez al módulo y lo fija a la estructura de la cubierta." },
  { key: "vidrio", nombre: "Vidrio templado", texto: "Deja pasar la luz y resiste el granizo, el viento y los cambios de temperatura." },
  { key: "eva", nombre: "EVA superior", texto: "Lámina transparente que sella las celdas por delante y las aísla de la humedad." },
  { key: "celdas", nombre: "Celdas de silicio", texto: "Convierten la luz en corriente continua. Unas cintas metálicas las conectan en serie." },
  { key: "eva", nombre: "EVA inferior", texto: "Sella las celdas por detrás y las mantiene en su sitio." },
  { key: "posterior", nombre: "Lámina posterior", texto: "Aísla la parte eléctrica y protege el módulo por la cara que no ve el sol." },
  { key: "caja", nombre: "Caja de conexiones", texto: "Saca los cables hacia el inversor. Sus diodos evitan que una celda a la sombra frene a las demás." },
] as const;

// Tramo del desplazamiento (0 a 1) en el que se explican las capas, una por turno.
// Antes de INICIO el módulo se abre; inicio.css calcula esa apertura a partir de `--p`.
const INICIO = 0.28;
const FIN = 0.94;

/**
 * Módulo fotovoltaico que se desarma al desplazarse y explica una capa cada
 * vez. El avance llega al CSS como `--p` (0 a 1); el resto lo hace inicio.css.
 * Con movimiento reducido se muestra desarmado y las capas se eligen con clic.
 */
export default function ExplodedPanel() {
  const ref = useRef<HTMLElement>(null);
  const [enCurso, setEnCurso] = useState<number | null>(null);   // la que marca el desplazamiento
  const [senalada, setSenalada] = useState<number | null>(null); // la que señala el cursor o el teclado
  const [abierto, setAbierto] = useState(false);                 // los rótulos solo responden con el módulo abierto

  useEffect(() => {
    const section = ref.current;
    if (!section) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      if (reduce.matches) { section.style.setProperty("--p", "1"); setEnCurso(v => v ?? 0); setAbierto(true); return; }
      const rect = section.getBoundingClientRect();
      const recorrido = rect.height - window.innerHeight;
      const p = recorrido > 0 ? Math.min(1, Math.max(0, -rect.top / recorrido)) : 1;
      section.style.setProperty("--p", p.toFixed(4));
      setAbierto(p >= 0.2);
      setEnCurso(p < INICIO ? null : Math.min(capas.length - 1, Math.floor((p - INICIO) / (FIN - INICIO) * capas.length)));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    reduce.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      reduce.removeEventListener("change", schedule);
    };
  }, []);

  /** Lleva el desplazamiento al turno de la capa `i`; sin recorrido, la marca directamente. */
  const irA = (i: number) => {
    const section = ref.current;
    if (!section) return;
    const recorrido = section.offsetHeight - window.innerHeight;
    if (recorrido <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setEnCurso(i); return; }
    const p = INICIO + ((i + 0.5) / capas.length) * (FIN - INICIO);
    window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY + recorrido * p, behavior: "smooth" });
  };

  const activa = senalada ?? enCurso;
  const actual = activa === null ? null : capas[activa];

  return <section ref={ref} id="como-esta-hecho" className="inicio-armado" aria-labelledby="armado-titulo">
    <div className="inicio-armado-pin">
      <div className="inicio-armado-texto">
        <h2 id="armado-titulo" className="inicio-h2">Un panel solar, capa por capa</h2>
        <p className="inicio-armado-entrada text-paragraph-lg text-text-sub-600">Desliza para separarlo y ver qué hace cada capa.</p>
        {/* La ficha cambia con el desplazamiento; la lista de abajo da el mismo contenido a los lectores de pantalla. */}
        <div className="inicio-ficha" aria-hidden="true">
          <p className="inicio-ficha-paso">{actual ? `Capa ${activa! + 1} de ${capas.length}` : "Módulo armado"}</p>
          <p className="inicio-ficha-nombre">{actual?.nombre ?? "Siete capas en una sola pieza"}</p>
          <p className="inicio-ficha-texto">{actual?.texto ?? "Así llega a la cubierta: prensado y sellado para aguantar a la intemperie."}</p>
          <div className="inicio-ficha-avance">
            {capas.map((capa, i) => <span key={capa.nombre} className={activa === null ? "" : i === activa ? "is-activa" : i < activa ? "is-vista" : ""}/>)}
          </div>
        </div>
        <ol className="sr-only">{capas.map(capa => <li key={capa.nombre}><strong>{capa.nombre}.</strong> {capa.texto}</li>)}</ol>
      </div>
      <div className="inicio-escenario">
        <div className="inicio-pila">
          <div className="inicio-modulo" aria-hidden="true">
            <span className="inicio-eje"/>
            {capas.map((capa, i) => <div key={capa.nombre} style={{ "--i": i } as React.CSSProperties}
              className={`inicio-capa inicio-capa-${capa.key}${activa === null ? "" : activa === i ? " is-activa" : " is-tenue"}`}>
              {capa.key === "celdas" && Array.from({ length: 60 }, (_, c) => <span key={c} className="inicio-celda"/>)}
            </div>)}
          </div>
          <ol className={`inicio-rotulos${abierto ? " is-abierto" : ""}`} aria-label="Capas del módulo" onPointerLeave={() => setSenalada(null)}>
            {capas.map((capa, i) => <li key={capa.nombre} className={`inicio-rotulo inicio-rotulo-${capa.key}`} style={{ "--i": i } as React.CSSProperties}>
              <button type="button" className="inicio-rotulo-boton" aria-pressed={activa === i}
                onPointerEnter={e => { if (e.pointerType === "mouse") setSenalada(i); }}
                onFocus={e => { if (e.currentTarget.matches(":focus-visible")) { setSenalada(i); irA(i); } }}
                onBlur={() => setSenalada(null)}
                onClick={() => irA(i)}>
                <span className="inicio-rotulo-numero" aria-hidden="true">{i + 1}</span>
                <span className="inicio-rotulo-nombre">{capa.nombre}</span>
              </button>
            </li>)}
          </ol>
        </div>
      </div>
    </div>
  </section>;
}
