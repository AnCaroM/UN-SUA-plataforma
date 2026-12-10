"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { Button } from "@/ui";
import { RiMoonLine, RiSunLine } from "@remixicon/react";
import { THEME_COLORS, THEME_COOKIE, type Tema } from "../../lib/theme";

const ThemeContext = createContext<{ tema: Tema; setTema: (tema: Tema) => void } | null>(null);

function applyTema(tema: Tema) {
  const root = document.documentElement;
  root.classList.toggle("light", tema === "claro");
  root.classList.toggle("dark", tema === "oscuro");
  document.cookie = tema === "sistema"
    ? `${THEME_COOKIE}=; path=/; max-age=0; samesite=lax`
    : `${THEME_COOKIE}=${tema}; path=/; max-age=31536000; samesite=lax`;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const prefersDark = meta.media.includes("dark");
    meta.content = tema === "sistema" ? (prefersDark ? THEME_COLORS.oscuro : THEME_COLORS.claro) : THEME_COLORS[tema];
  }
}

export function ThemeProvider({ initial, children }: { initial: Tema; children: React.ReactNode }) {
  const [tema, setState] = useState(initial);
  const setTema = useCallback((next: Tema) => { applyTema(next); setState(next); }, []);
  return <ThemeContext.Provider value={{ tema, setTema }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme debe usarse dentro de ThemeProvider");
  return context;
}

/**
 * Botón del encabezado: alterna entre claro y oscuro. El icono y el texto se
 * eligen con CSS (`dark:`), así coinciden con el tema desde el primer pintado.
 */
export function ThemeToggle() {
  const { tema, setTema } = useTheme();
  const toggle = () => {
    const dark = tema === "oscuro" || (tema === "sistema" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    setTema(dark ? "claro" : "oscuro");
  };
  return <Button.Root variant="basic" size="xsmall" onClick={toggle} title="Cambiar tema" className="unsua-boton-icono w-8 px-0">
    <RiMoonLine className="size-4 dark:hidden" aria-hidden="true"/>
    <RiSunLine className="hidden size-4 dark:block" aria-hidden="true"/>
    <span className="sr-only dark:hidden">Cambiar a tema oscuro</span>
    <span className="sr-only hidden dark:inline">Cambiar a tema claro</span>
  </Button.Root>;
}
