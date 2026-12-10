import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Tamaños de letra del sistema de diseño de UN-SUA (design-system/base.css). Sin esta lista,
// tailwind-merge los toma por colores de texto y descarta uno de los dos.
const TAMANOS = [
  "title-h1", "title-h2", "title-h3", "title-h4", "title-h5", "title-h6",
  "label-xl", "label-lg", "label-md", "label-sm", "label-xs", "label-2xs",
  "paragraph-xl", "paragraph-lg", "paragraph-md", "paragraph-sm", "paragraph-xs",
  "subheading-md", "subheading-sm", "subheading-xs", "subheading-2xs",
];

const fusionar = extendTailwindMerge({
  extend: { classGroups: { "font-size": TAMANOS.map(t => `text-${t}`) } },
});

/** Une clases y deja la última cuando dos chocan (p. ej. `py-3` del componente y `py-2` de la vista). */
export function cn(...clases: ClassValue[]) {
  return fusionar(clsx(clases));
}
