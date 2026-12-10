import { useId, type ReactNode } from "react";

/**
 * Sección de una vista: una tarjeta con título, una frase que dice qué se ve y,
 * a la derecha, sus acciones. Un módulo por sección. `id` permite llevar el
 * desplazamiento hasta ella.
 */
export default function Section({ id, title, lead, actions, children }: { id?: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  const titleId = useId();
  return <section id={id} className="unsua-card unsua-section" aria-labelledby={titleId}>
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-2xl space-y-1.5">
        <h2 id={titleId} className="text-title-h6 text-balance">{title}</h2>
        {lead && <p className="text-paragraph-md text-text-sub-600">{lead}</p>}
      </div>
      {actions}
    </header>
    {children}
  </section>;
}

/** Letra pequeña de una sección: plegada, para no competir con el dato. */
export function Nota({ title, children }: { title: string; children: ReactNode }) {
  return <details className="text-paragraph-sm text-text-sub-600">
    <summary className="cursor-pointer text-label-sm text-text-strong-950">{title}</summary>
    <div className="mt-3 max-w-3xl space-y-2">{children}</div>
  </details>;
}
