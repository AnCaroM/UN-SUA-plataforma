// Guarda la personalización de marca en la carpeta de datos (fuera de git).
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_BRANDING, normalizeBranding } from "./branding-options.mjs";

/** @typedef {import("./branding-options.mjs").Branding} Branding */
/** @typedef {import("./branding-options.mjs").LogoSlot} LogoSlot */

export function brandingDir(env = process.env) {
  return path.join(env.UNSUA_DATA_DIR ?? path.resolve(process.cwd(), "..", "data"), "branding");
}
const settingsFile = (/** @type {string} */ dir) => path.join(dir, "marca.json");
const logoFile = (/** @type {string} */ dir, /** @type {LogoSlot} */ slot) => path.join(dir, `logo-${slot}`);

async function writeAtomic(/** @type {string} */ file, /** @type {string | Uint8Array} */ data) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, data, { mode: 0o600 });
  await rename(temp, file);
}

/** @returns {Promise<Branding>} */
export async function readBranding(dir = brandingDir()) {
  try {
    return normalizeBranding(JSON.parse(await readFile(settingsFile(dir), "utf8")));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") console.error("No se pudo leer la personalización de marca:", error);
    return normalizeBranding(DEFAULT_BRANDING);
  }
}

/**
 * @param {Branding} next valores ya validados
 * @param {Partial<Record<LogoSlot, { bytes: Uint8Array, type: string } | null>>} files
 *   archivo nuevo, `null` para quitarlo o ausente para conservarlo
 * @returns {Promise<Branding>}
 */
export async function saveBranding(next, files = {}, dir = brandingDir()) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const current = await readBranding(dir);
  const propio = { ...current.propio };
  for (const slot of /** @type {LogoSlot[]} */ (["claro", "oscuro"])) {
    const file = files[slot];
    if (file === undefined) continue;
    if (file === null) { await rm(logoFile(dir, slot), { force: true }); propio[slot] = null; continue; }
    await writeAtomic(logoFile(dir, slot), file.bytes);
    propio[slot] = { type: file.type, version: Date.now() };
  }
  const saved = normalizeBranding({ ...next, propio });
  await writeAtomic(settingsFile(dir), JSON.stringify(saved, null, 2));
  return saved;
}

/** @param {LogoSlot} slot */
export async function readLogo(slot, dir = brandingDir()) {
  const branding = await readBranding(dir);
  const stored = branding.propio[slot];
  if (!stored) return null;
  try { return { bytes: await readFile(logoFile(dir, slot)), type: stored.type }; }
  catch { return null; }
}
