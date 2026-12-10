// Personalización de marca: valores por defecto, opciones de logotipo y
// validación. Sin dependencias de Node, para usarlo también en el navegador.

/** @typedef {"horizontal" | "monocromo" | "isotipo" | "propio"} LogoChoice */
/** @typedef {"claro" | "oscuro"} LogoSlot */
/** @typedef {{ type: string, version: number }} StoredLogo */
/**
 * @typedef {{
 *   logo: LogoChoice,
 *   subtitulo: string,
 *   etiqueta: string,
 *   institucion: string,
 *   propio: { claro: StoredLogo | null, oscuro: StoredLogo | null },
 * }} Branding
 */

export const LOGO_SLOTS = /** @type {const} */ (["claro", "oscuro"]);
export const LOGO_MAX_BYTES = 512 * 1024;
export const LOGO_TYPES = /** @type {const} */ (["image/svg+xml", "image/png", "image/webp"]);
export const TEXT_LIMITS = { subtitulo: 60, etiqueta: 40, institucion: 80 };

/** @type {Branding} */
export const DEFAULT_BRANDING = Object.freeze({
  logo: "horizontal",
  subtitulo: "Monitorización fotovoltaica",
  etiqueta: "Prototipo de investigación",
  institucion: "Universidad Nacional de Colombia",
  propio: Object.freeze({ claro: null, oscuro: null }),
});

const ISOTIPO = "/assets/logos/unsua-isotipo-color.svg";
export const LOGO_OPTIONS = /** @type {const} */ ([
  { id: "horizontal", label: "Horizontal a color", description: "Versión principal del kit de marca.", claro: "/assets/logos/unsua-horizontal-color.svg", oscuro: "/assets/logos/unsua-horizontal-fondo-oscuro.svg" },
  { id: "monocromo", label: "Horizontal a una tinta", description: "Verde sobre claro y blanco sobre oscuro.", claro: "/assets/logos/unsua-horizontal-verde.svg", oscuro: "/assets/logos/unsua-horizontal-blanco.svg" },
  { id: "isotipo", label: "Solo isotipo", description: "Sol, panel y montículos, sin el nombre.", claro: ISOTIPO, oscuro: ISOTIPO },
  { id: "propio", label: "Logotipo propio", description: "Una versión para fondo claro y, si quieres, otra para oscuro.", claro: null, oscuro: null },
]);

/** @param {unknown} value @returns {value is LogoChoice} */
export function isLogoChoice(value) {
  return LOGO_OPTIONS.some(option => option.id === value);
}

/** Texto de una línea: sin caracteres de control, espacios simples, recortado. */
export function cleanText(value, max) {
  if (typeof value !== "string") return null;
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** @param {unknown} value @returns {StoredLogo | null} */
function cleanStored(value) {
  if (!value || typeof value !== "object") return null;
  const { type, version } = /** @type {Record<string, unknown>} */ (value);
  if (typeof type !== "string" || !LOGO_TYPES.includes(/** @type {any} */ (type))) return null;
  if (typeof version !== "number" || !Number.isFinite(version)) return null;
  return { type, version };
}

/**
 * Normaliza un objeto guardado o recibido. Lo inválido vuelve al valor por defecto.
 * @param {unknown} input
 * @returns {Branding}
 */
export function normalizeBranding(input) {
  const source = input && typeof input === "object" ? /** @type {Record<string, any>} */ (input) : {};
  const text = (/** @type {keyof typeof TEXT_LIMITS} */ key) => cleanText(source[key], TEXT_LIMITS[key]) ?? DEFAULT_BRANDING[key];
  const propio = { claro: cleanStored(source.propio?.claro), oscuro: cleanStored(source.propio?.oscuro) };
  let logo = isLogoChoice(source.logo) ? source.logo : DEFAULT_BRANDING.logo;
  if (logo === "propio" && !propio.claro) logo = DEFAULT_BRANDING.logo;
  return { logo, subtitulo: text("subtitulo"), etiqueta: text("etiqueta"), institucion: text("institucion"), propio };
}

/**
 * Archivos de logotipo para un tema claro y uno oscuro.
 * @param {Branding} branding
 * @returns {{ claro: string, oscuro: string, isotipo: boolean }}
 */
export function logoSources(branding) {
  if (branding.logo === "propio" && branding.propio.claro) {
    const url = (/** @type {LogoSlot} */ slot, /** @type {StoredLogo} */ stored) => `/api/branding/logo/${slot}?v=${stored.version}`;
    const claro = url("claro", branding.propio.claro);
    return { claro, oscuro: branding.propio.oscuro ? url("oscuro", branding.propio.oscuro) : claro, isotipo: false };
  }
  const option = LOGO_OPTIONS.find(item => item.id === branding.logo && item.claro) ?? LOGO_OPTIONS[0];
  return { claro: /** @type {string} */ (option.claro), oscuro: /** @type {string} */ (option.oscuro), isotipo: option.id === "isotipo" };
}

/**
 * Reconoce el formato por su contenido, no por el nombre ni por lo que declare el navegador.
 * @param {Uint8Array} bytes
 * @returns {"image/png" | "image/webp" | "image/svg+xml" | null}
 */
export function sniffImage(bytes) {
  const starts = (/** @type {number[]} */ sig, offset = 0) => sig.every((byte, i) => bytes[offset + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 2048)).replace(/^﻿/, "");
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}
