"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Badge, Divider, TabMenuVertical } from "@/ui";
import { RiBillLine, RiCloseLine, RiDashboard3Line, RiMenuLine, RiPaletteLine, RiSparklingLine, RiSunLine } from "@remixicon/react";
import SessionStatus from "./session-status";
import { Logo, PageBand } from "./brand";
import { ThemeProvider, ThemeToggle } from "./theme";
import { logoSources, type Branding } from "../../lib/branding-options.mjs";
import type { Tema } from "../../lib/theme";

const inversor = { badge: "Inversor real", color: "green", note: "Mediciones del inversor SAJ. Acceso de solo lectura." } as const;
const medidor = { badge: "Medidor y facturas", color: "green", note: "Lecturas del medidor físico, datos del vatímetro SEC-C y facturas registradas. Cada cifra indica su origen." } as const;
const facturas = { badge: "Facturas EBSA", color: "green", note: "Facturas de EBSA copiadas a mano en la plataforma. No se interpretan con IA ni salen de la instalación." } as const;

// `source` indica de dónde salen los datos del módulo; sin él no se muestra fuente.
export const modules = [
  { path: "/inversor", title: "Inversor SAJ", description: "Generación real, entradas solares, fases AC e histórico de la instalación.", icon: RiSunLine, source: inversor, band: false },
  { path: "/medidor", title: "Medidor", description: "El medidor de EBSA con la última muestra del vatímetro, sus lecturas y las facturas con el ahorro estimado.", icon: RiDashboard3Line, source: medidor },
  { path: "/facturas", title: "Facturas EBSA", description: "Registra cada factura en un formulario con la forma del papel y consúltala con su original.", icon: RiBillLine, source: facturas },
  // band: false deja la página sin banda: el chat ocupa la vista y lleva su propio h1.
  { path: "/asistente", title: "Asistente IA", description: "Pregunta en lenguaje natural por las mediciones de la planta.", icon: RiSparklingLine, source: inversor, band: false },
  { path: "/personalizacion", title: "Personalización", description: "Tema, logotipo y textos de identidad de la plataforma.", icon: RiPaletteLine, source: null },
];

/**
 * Barra superior en pantallas de menos de 1024 px: logotipo, tema y un botón que
 * abre el menú de módulos. En pantallas anchas el menú es la barra lateral.
 */
function MobileBar({ branding, active }: { branding: Branding; active: string | undefined }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const logo = logoSources(branding);
  // Se cierra al cambiar de página y con Escape, devolviendo el foco al botón.
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return <div className="sticky top-0 z-40 lg:hidden">
    <div className="flex items-center justify-between gap-3 border-b border-stroke-soft-200 bg-bg-weak-25/90 px-4 py-2 backdrop-blur-md sm:px-5">
      <Link href="/inversor" aria-label="UN-SUA, inicio del panel" className="unsua-tactil inline-flex items-center [&_img]:h-9"><Logo claro={logo.claro} oscuro={logo.oscuro}/></Link>
      <div className="flex items-center gap-2">
        <ThemeToggle/>
        <button ref={button} type="button" className="unsua-menu-boton" aria-expanded={open} aria-controls="menu-modulos" onClick={() => setOpen(v => !v)}>
          {open ? <RiCloseLine aria-hidden="true"/> : <RiMenuLine aria-hidden="true"/>}<span>{open ? "Cerrar" : "Menú"}</span>
        </button>
      </div>
    </div>
    {open && <div className="fixed inset-0 top-14 -z-10 bg-black/30" aria-hidden="true" onClick={() => setOpen(false)}/>}
    {open && <nav id="menu-modulos" aria-label="Módulos de UN-SUA" className="unsua-menu-panel">
      <ul className="grid gap-1 sm:grid-cols-2">{modules.map(module => <li key={module.path}>
        <Link href={module.path} aria-current={active === module.path ? "page" : undefined} className="unsua-menu-item">
          <span className="unsua-chip" data-tone={active === module.path ? undefined : "neutro"}><module.icon aria-hidden="true"/></span>
          <span className="min-w-0"><span className="block text-label-md">{module.title}</span><span className="block text-paragraph-sm text-text-sub-600">{module.description}</span></span>
        </Link>
      </li>)}</ul>
      {(branding.subtitulo || branding.institucion) && <p className="mt-4 border-t border-stroke-soft-200 px-2 pt-4 text-paragraph-xs text-text-sub-600">{[branding.subtitulo, branding.institucion].filter(Boolean).join(" · ")}</p>}
    </nav>}
  </div>;
}

function Shell({ branding, children }: { branding: Branding; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const active = modules.find(module => module.path === pathname);
  const source = active?.source;
  const logo = logoSources(branding);
  return <TabMenuVertical.Root value={active?.path ?? ""} onValueChange={value => router.push(value)} className="min-h-screen bg-bg-weak-25 text-text-strong-950">
    <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 bg-bg-white-0 p-3 text-label-sm">Saltar al contenido</a>
    <MobileBar branding={branding} active={active?.path}/>
    <div className="mx-auto grid min-h-screen max-w-screen-2xl grid-cols-1 lg:grid-cols-[228px_minmax(0,1fr)]">
      <aside className="hidden flex-col gap-6 px-4 py-7 lg:sticky lg:top-0 lg:flex lg:h-screen" aria-label="Módulos de UN-SUA">
        <div className="space-y-1.5 px-2">
          <Logo claro={logo.claro} oscuro={logo.oscuro}/>
          {branding.subtitulo && <p className="text-paragraph-xs text-text-sub-600">{branding.subtitulo}</p>}
        </div>
        {branding.etiqueta && <div className="px-2"><Badge.Root color="gray" size="small">{branding.etiqueta}</Badge.Root></div>}
        <div><p className="mb-3 px-2 text-subheading-xs text-text-soft-400">Plataforma</p>
          {/* R1/R3: original DS navigation on the frame; no custom navigation skin. */}
          <TabMenuVertical.List aria-label="Capacidades del sistema">
            {modules.map(module => <TabMenuVertical.Trigger key={module.path} value={module.path} aria-current={pathname === module.path ? "page" : undefined}><TabMenuVertical.Icon as={module.icon}/><span>{module.title}</span></TabMenuVertical.Trigger>)}
          </TabMenuVertical.List>
        </div>
        <div className="mt-auto space-y-4 px-2"><Divider.Root/>{branding.institucion && <p className="max-w-40 text-paragraph-xs text-text-sub-600">{branding.institucion}</p>}<p className="text-paragraph-xs text-text-soft-400">Adquisición · Datos · Análisis</p></div>
      </aside>
      {/* En el móvil el contenido ocupa todo el ancho: sin margen ni marco alrededor. */}
      <div className="min-w-0 sm:px-5 sm:pb-5 sm:pt-5 lg:pl-0">
        <div className="min-h-[calc(100vh-40px)] bg-bg-white-0 sm:rounded-frame sm:shadow-card">
          <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-stroke-soft-200 px-4 py-3 sm:px-8 sm:py-4">
            <div className="hidden items-center gap-2 text-label-sm sm:flex"><RiSunLine className="size-4 text-warning-base" aria-hidden="true"/><span>UN-SUA</span><span className="text-text-soft-400">/</span><span className="text-text-sub-600">{active?.title ?? "Página"}</span></div>
            <div className="flex flex-wrap items-center gap-3"><SessionStatus/>{source && <><span className="hidden text-paragraph-xs text-text-sub-600 md:block">Hora de los datos · Bogotá</span><Badge.Root color={source.color} size="small">{source.badge}</Badge.Root></>}<span className="hidden lg:inline-flex"><ThemeToggle/></span></div>
          </header>
          <main id="contenido" className="space-y-6 px-4 py-5 sm:px-8 sm:py-8">
            {active?.band !== false && <PageBand title={active?.title ?? "Página no encontrada"} description={active?.description}/>}
            {active ? <TabMenuVertical.Content value={active.path} className="space-y-6 outline-none">{children}</TabMenuVertical.Content> : children}
            <footer className="flex flex-wrap justify-between gap-2 border-t border-stroke-soft-200 pt-5 text-paragraph-xs text-text-soft-400"><span>{source?.note ?? "El logotipo y los textos se aplican a todas las personas; el tema, solo a este navegador."}</span><span>UN-SUA · Proyecto de grado</span></footer>
          </main>
        </div>
      </div>
    </div>
  </TabMenuVertical.Root>;
}
// Páginas con su propio diseño, sin menú ni marco del panel (p. ej. la página de inicio).
const standalone = new Set(["/inicio"]);

export default function AppShell({ tema, branding, children }: { tema: Tema; branding: Branding; children: React.ReactNode }) {
  const pathname = usePathname();
  return <ThemeProvider initial={tema}>{standalone.has(pathname) ? children : <Shell branding={branding}>{children}</Shell>}</ThemeProvider>;
}
