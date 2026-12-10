import type { Metadata } from "next";
import { Button } from "@/ui";
import { Isotipo, Logo } from "../components/brand";
import { ThemeToggle } from "../components/theme";
import ExplodedPanel from "./exploded-panel";
import LiveReading from "./live-reading";
import "./inicio.css";

export const metadata: Metadata = {
  title: "UN-SUA | Inicio",
  description: "Monitorización de la instalación solar de Casablanca Muebles, en Tunja.",
};

const datos = [
  { dt: "Inversor", dd: "SAJ R6 de 10 kW, trifásico" },
  { dt: "Conexión", dd: "Modbus, solo lectura" },
  { dt: "Frecuencia", dd: "Una muestra por minuto" },
  { dt: "Almacenamiento", dd: "En la Raspberry Pi, en Tunja" },
];

const lugar = [
  { dt: "Ciudad", dd: "Tunja, Boyacá" },
  { dt: "Altitud", dd: "Más de 2.800 metros sobre el nivel del mar" },
  { dt: "Proyecto", dd: "Trabajo de grado de la Universidad Nacional de Colombia. Es un prototipo de investigación." },
];

const pasos = [
  { titulo: "Los paneles", texto: "Captan la luz sobre la cubierta y entregan corriente continua al inversor.", foto: { src: "/assets/fotos/instalacion.webp", alt: "Dos personas instalan módulos solares sobre un tejado." } },
  { titulo: "El inversor SAJ", texto: "Convierte esa corriente en alterna trifásica y lleva la cuenta de la energía generada.", foto: null },
  { titulo: "La Raspberry Pi", texto: "Consulta el inversor a través del SEC-C por la red local cada minuto y guarda la respuesta. Solo lee: nunca cambia su configuración.", foto: { src: "/assets/fotos/raspberry-pi.webp", alt: "Placa Raspberry Pi 4 vista desde arriba." } },
  { titulo: "El panel UN-SUA", texto: "Te muestra la potencia, las entradas PV1 y PV2, las tres fases, las temperaturas y el histórico, con descarga en CSV.", foto: null },
];

const creditos = [
  { obra: "Paneles en campo", autor: "Grendelkhan", licencia: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Ground_mounted_solar_panels.gk.jpg" },
  { obra: "Instalación en tejado", autor: "Stefan Thiesen", licencia: "CC BY-SA 3.0", url: "https://commons.wikimedia.org/wiki/File:Installation_of_photovoltaic_modules_on_roof.jpg" },
  { obra: "Raspberry Pi 4", autor: "Laserlicht", licencia: "CC BY-SA 4.0", url: "https://commons.wikimedia.org/wiki/File:Raspberry_Pi_4_Model_B_-_Top.jpg" },
  { obra: "Celdas", autor: "SayCheeeeeese", licencia: "CC0", url: "https://commons.wikimedia.org/wiki/File:Vermont_Law_School_Solar_Panel_Array-2.JPG" },
];

function EntrarAlPanel({ size = "medium" }: { size?: "medium" | "small" }) {
  return <Button.Root asChild variant="primary" mode="filled" size={size}><a href="/inversor" className="unsua-tactil">{size === "small" ? <><span className="min-[400px]:hidden">Entrar</span><span className="hidden min-[400px]:inline">Entrar al panel</span></> : "Entrar al panel"}</a></Button.Root>;
}

/** Inversor dibujado: caja, pantalla y disipador. Ilustración, no la foto del equipo. */
function InversorDibujo() {
  return <div className="inicio-inversor" aria-hidden="true"><span className="inicio-inversor-pantalla"/><span className="inicio-inversor-led"/></div>;
}

/** Miniatura del panel: el isotipo y una curva de generación de un día cualquiera. */
function PanelDibujo() {
  return <div className="inicio-pantalla" aria-hidden="true">
    <div className="flex items-center gap-2"><Isotipo size={22}/><span className="h-1.5 w-16 rounded-full bg-stroke-soft-200"/></div>
    <svg viewBox="0 0 200 80" className="mt-3 w-full" preserveAspectRatio="none">
      <path d="M0 78 C40 78 55 60 75 34 S105 4 115 6 S150 40 170 66 S195 78 200 78" className="inicio-pantalla-curva"/>
    </svg>
    <div className="mt-2 grid grid-cols-3 gap-1.5">{[0, 1, 2].map(i => <span key={i} className="h-5 rounded-md bg-bg-weak-50"/>)}</div>
  </div>;
}

export default function Inicio() {
  return <div className="inicio min-h-screen bg-bg-white-0 text-text-strong-950">
    <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 bg-bg-white-0 p-3 text-label-sm">Saltar al contenido</a>
    <header className="inicio-cabecera">
      <a href="/inicio" aria-label="UN-SUA, inicio" className="unsua-tactil inline-flex items-center"><Logo claro="/assets/logos/unsua-horizontal-color.svg" oscuro="/assets/logos/unsua-horizontal-fondo-oscuro.svg" alt="UN-SUA"/></a>
      <nav aria-label="Secciones" className="hidden items-center gap-8 text-label-sm text-text-sub-600 md:flex">
        <a href="#como-esta-hecho" className="inicio-enlace">El panel por dentro</a>
        <a href="#recorrido" className="inicio-enlace">Cómo funciona</a>
        <a href="#instalacion" className="inicio-enlace">La instalación</a>
      </nav>
      <div className="flex items-center gap-2"><ThemeToggle/><EntrarAlPanel size="small"/></div>
    </header>

    <main id="contenido">
      <section className="inicio-portada" aria-labelledby="portada-titulo">
        <div className="inicio-portada-texto">
          <h1 id="portada-titulo" className="inicio-h1">El sol de Tunja, medido minuto a minuto</h1>
          <p className="max-w-[32rem] text-paragraph-lg text-text-sub-600">UN-SUA lee cada minuto el inversor de la instalación solar de Casablanca Muebles y te muestra cuánto genera, cómo va cada fase y qué pasó en los últimos días.</p>
          <div className="flex flex-wrap gap-3">
            <EntrarAlPanel/>
            <Button.Root asChild variant="basic" size="medium"><a href="#como-esta-hecho" className="unsua-tactil">Ver cómo funciona</a></Button.Root>
          </div>
        </div>
        <figure className="inicio-portada-foto">
          <img src="/assets/fotos/paneles-cielo.webp" alt="Fila de módulos solares sobre el césped bajo un cielo azul con nubes." width={1800} height={1200} fetchPriority="high"/>
          <LiveReading/>
        </figure>
        <dl className="inicio-datos" aria-label="La instalación en cuatro datos">
          {datos.map(d => <div key={d.dt}><dt>{d.dt}</dt><dd>{d.dd}</dd></div>)}
        </dl>
      </section>

      <ExplodedPanel/>

      <section id="recorrido" className="inicio-recorrido" aria-labelledby="recorrido-titulo">
        <div className="inicio-encabezado">
          <h2 id="recorrido-titulo" className="inicio-h2">Del techo a tu pantalla</h2>
          <p className="text-paragraph-lg text-text-sub-600">Cada lectura pasa por cuatro pasos, desde que la luz toca una celda hasta que la ves en el panel.</p>
        </div>
        <ol className="inicio-ruta">
          {pasos.map((paso, i) => <li key={paso.titulo} className="inicio-ruta-paso">
            <span className="inicio-ruta-numero" aria-hidden="true">{i + 1}</span>
            <div className="inicio-ruta-cuerpo">
              <div className="inicio-ruta-texto">
                <h3>{paso.titulo}</h3>
                <p>{paso.texto}</p>
              </div>
              <div className="inicio-paso-visual">
                {paso.foto ? <img src={paso.foto.src} alt={paso.foto.alt} loading="lazy"/> : i === 1 ? <InversorDibujo/> : <PanelDibujo/>}
              </div>
            </div>
          </li>)}
        </ol>
      </section>

      <section id="instalacion" className="inicio-lugar" aria-labelledby="tunja-titulo">
        <div className="inicio-lugar-texto">
          <p className="inicio-casablanca">Casablanca Muebles</p>
          <h2 id="tunja-titulo" className="inicio-h2">Una instalación real, en Tunja</h2>
          <p>Los paneles están en la sede de Casablanca Muebles. A la altura de Tunja el sol pega fuerte y el clima cambia rápido: por eso vale la pena medir cada minuto.</p>
          <dl className="inicio-lugar-datos">
            {lugar.map(d => <div key={d.dt}><dt>{d.dt}</dt><dd>{d.dd}</dd></div>)}
          </dl>
        </div>
        <figure className="inicio-lugar-foto">
          <img src="/assets/fotos/fachada-casablanca-tunja.webp" alt="Fachada de Casablanca en Tunja: el letrero «Casablanca, arte mobiliario» sobre la entrada, el emblema de la corona a la izquierda y una vitrina con muebles." width={1086} height={1448} loading="lazy"/>
        </figure>
      </section>

      <section className="inicio-cierre" aria-labelledby="cierre-titulo">
        <img src="/assets/fotos/celdas.webp" alt="" loading="lazy"/>
        <div className="inicio-cierre-texto">
          <h2 id="cierre-titulo" className="inicio-h2">Mira cuánto genera hoy</h2>
          <p className="text-paragraph-lg">Entra con tu correo autorizado. Te enviaremos un código de un solo uso.</p>
          <EntrarAlPanel/>
        </div>
      </section>
    </main>

    <footer className="inicio-pie">
      <div className="flex items-center gap-3"><Isotipo size={36}/><div><p className="text-label-sm">UN-SUA</p><p className="text-paragraph-xs text-text-sub-600">Proyecto de grado, Universidad Nacional de Colombia</p></div></div>
      <p className="max-w-3xl text-paragraph-xs text-text-soft-400">La foto de la fachada es de Casablanca Muebles. Las demás son de referencia, de Wikimedia Commons, y no muestran su instalación.{" "}
        {creditos.map((c, i) => <span key={c.url}><a href={c.url} className="underline decoration-stroke-soft-200 underline-offset-2 hover:text-text-sub-600" rel="noreferrer" target="_blank">{c.obra}</a>: {c.autor}, {c.licencia}{i < creditos.length - 1 ? "; " : "."}</span>)}
      </p>
    </footer>
  </div>;
}
