// Sol, la mascota de UN-SUA (kit `Animaciones/`). Dos capas del favicon
// aprobado: los rayos, que se mueven según el estado, y el rostro, que
// nunca se mueve. Estilos en `design-system/recipes.css` (`.unsua-mascota`).

export type EstadoMascota = "reposo" | "escuchando" | "pensando" | "respondiendo" | "listo" | "error";

/**
 * `listo` y `error` se ven una vez y vuelven solos a `reposo`.
 * `quieta` la deja sin movimiento (p. ej. respuestas anteriores del chat).
 * Sin `etiqueta` es decorativa y queda oculta a los lectores de pantalla.
 */
export function Mascota({ estado = "reposo", size = 40, quieta = false, etiqueta, className = "" }: { estado?: EstadoMascota; size?: number; quieta?: boolean; etiqueta?: string; className?: string }) {
  return <span className={`unsua-mascota unsua-mascota-${estado} ${quieta ? "unsua-mascota-quieta" : ""} ${className}`} style={{ width: size, height: size }}
    role={etiqueta ? "img" : undefined} aria-label={etiqueta} aria-hidden={etiqueta ? undefined : true}>
    <img src="/mascota/sol-rayos.webp" alt="" draggable={false} className="unsua-mascota-rayos"/>
    <img src="/mascota/sol-rostro.webp" alt="" draggable={false}/>
  </span>;
}
