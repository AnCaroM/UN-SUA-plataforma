import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "../design-system/index.css";
import "./globals.css";
import AppShell from "./components/app-shell";
import { readBranding } from "../lib/branding-store.mjs";
import { THEME_COLORS, THEME_COOKIE, parseTema, themeClass } from "../lib/theme";

export const metadata: Metadata = {
  title: "UN-SUA | Monitorización fotovoltaica",
  description: "Plataforma de adquisición, históricos, análisis y consulta fotovoltaica UN-SUA",
};

async function currentTema() {
  return parseTema((await cookies()).get(THEME_COOKIE)?.value);
}

export async function generateViewport(): Promise<Viewport> {
  const tema = await currentTema();
  const color = (mode: "claro" | "oscuro") => tema === "sistema" ? THEME_COLORS[mode] : THEME_COLORS[tema];
  return { themeColor: [
    { media: "(prefers-color-scheme: light)", color: color("claro") },
    { media: "(prefers-color-scheme: dark)", color: color("oscuro") },
  ] };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [tema, branding] = await Promise.all([currentTema(), readBranding()]);
  // suppressHydrationWarning: extensiones del navegador (p. ej. ColorZilla) añaden
  // atributos a <body> antes de que cargue React; el tema cambia la clase de <html>.
  return <html lang="es" className={themeClass(tema)} suppressHydrationWarning><body suppressHydrationWarning><AppShell tema={tema} branding={branding}>{children}</AppShell></body></html>;
}
