// Tema de la interfaz. Se guarda por navegador en una cookie para que el
// servidor pinte la página ya con el tema correcto.
export type Tema = "claro" | "oscuro" | "sistema";
export const THEME_COOKIE = "unsua-tema";
export const THEME_COLORS = { claro: "#fafafa", oscuro: "#121212" } as const;

export function parseTema(value: string | undefined | null): Tema {
  return value === "claro" || value === "oscuro" ? value : "sistema";
}
/** Clase de <html>: `light` o `dark` fuerzan el tema; sin clase sigue al sistema. */
export function themeClass(tema: Tema) {
  return tema === "claro" ? "light" : tema === "oscuro" ? "dark" : undefined;
}
