import type { ElementType, ReactNode } from "react";

type Tone = "marca" | "sol" | "panel" | "neutro";

/**
 * Indicador: una cifra con su etiqueta y, debajo, de dónde sale o qué tan
 * reciente es. El tono del icono dice el origen del dato: `sol` para
 * generación y energía, `panel` para corriente continua de los módulos,
 * `marca` para estado general y `neutro` para metadatos.
 */
export default function StatCard({ label, value, caption, icon: Icon, tone = "marca", compact = false }: {
  label: string; value: ReactNode; caption?: ReactNode; icon?: ElementType; tone?: Tone; compact?: boolean;
}) {
  // En el móvil van de dos en dos: menos relleno, cifra un paso menor y el icono
  // a la derecha solo desde 640 px, para que la cifra tenga todo el ancho.
  return <section className="unsua-card flex min-w-0 flex-col gap-2 p-4 sm:gap-3 sm:p-5" aria-label={label}>
    <div className="flex items-start justify-between gap-3">
      <p className="pt-1 text-label-sm text-text-sub-600">{label}</p>
      {Icon && <span className="hidden sm:block"><span className="unsua-chip" data-tone={tone === "marca" ? undefined : tone}><Icon aria-hidden="true"/></span></span>}
    </div>
    <p className={`${compact ? "text-label-lg font-semibold" : "text-title-h6 sm:text-title-h5"} break-words tabular-nums`}>{value}</p>
    {caption && <p className="text-paragraph-xs text-text-soft-400">{caption}</p>}
  </section>;
}
