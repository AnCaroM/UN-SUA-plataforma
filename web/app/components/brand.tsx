// Piezas de marca de UN-SUA. Uso y reglas: design-system/README.md

/**
 * Logotipo de la plataforma. Recibe la pareja de archivos para tema claro y
 * oscuro (ver `logoSources` en lib/branding-options.mjs) y muestra el que
 * corresponde con `dark:`. Altura fija; el ancho se adapta al archivo.
 */
export function Logo({ claro, oscuro, alt = "UN-SUA", className = "" }: { claro: string; oscuro: string; alt?: string; className?: string }) {
  const img = "h-[46px] w-auto max-w-[180px] object-contain object-left";
  return <span className={`inline-flex ${className}`}>
    <img src={claro} alt={alt} height={46} className={`${img} block dark:hidden`}/>
    <img src={oscuro} alt={alt} height={46} className={`${img} hidden dark:block`}/>
  </span>;
}

/** Isotipo (sol, panel y montículos) sin texto. Decorativo salvo que se pase `alt`. */
export function Isotipo({ size = 40, alt = "", className = "" }: { size?: number; alt?: string; className?: string }) {
  return <img src="/assets/logos/unsua-isotipo-color.svg" alt={alt} width={size} height={Math.round(size * 740 / 960)} className={className}/>;
}

/**
 * Banda de página: título y descripción del módulo sobre el paisaje del
 * isotipo. Una por página, al inicio del contenido. Los montículos son las
 * curvas de `fondos/unsua-hero-background.svg` del kit visual.
 */
export function PageBand({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return <div className="unsua-banda px-5 py-6 sm:px-7 sm:py-7">
    <svg className="unsua-banda-paisaje" viewBox="600 520 1320 440" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <circle className="sol" cx="1570" cy="330" r="350"/>
      <path className="monte-1" d="M0 810 Q310 615 670 760 Q970 865 1230 710 Q1590 490 1920 715 L1920 960 L0 960Z"/>
      <path className="monte-2" d="M0 895 Q300 725 650 870 Q920 970 1250 795 Q1620 635 1920 825 L1920 960 L0 960Z"/>
      <path className="monte-3" d="M0 965 Q420 830 720 920 Q1080 1000 1400 870 Q1690 745 1920 885 L1920 960Z"/>
    </svg>
    <div className="max-w-2xl space-y-2">
      <h1 className="text-title-h4 text-balance">{title}</h1>
      {description && <p className="text-paragraph-md text-text-sub-600">{description}</p>}
      {children}
    </div>
  </div>;
}
