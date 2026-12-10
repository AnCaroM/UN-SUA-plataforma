import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_BRANDING, cleanText, logoSources, normalizeBranding, sniffImage } from "../lib/branding-options.mjs";
import { readBranding, readLogo, saveBranding } from "../lib/branding-store.mjs";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const text = (s) => new TextEncoder().encode(s);

test("reconoce imágenes por su contenido", () => {
  assert.equal(sniffImage(PNG), "image/png");
  assert.equal(sniffImage(text("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffImage(text('﻿<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')), "image/svg+xml");
  assert.equal(sniffImage(text("<html><svg></svg></html>")), null);
  assert.equal(sniffImage(text("GIF89a")), null);
});

test("normaliza textos y descarta valores inválidos", () => {
  assert.equal(cleanText("  Planta\n\tpiloto  ", 60), "Planta piloto");
  assert.equal(cleanText("x".repeat(100), 60).length, 60);
  const branding = normalizeBranding({ logo: "otro", subtitulo: 12, etiqueta: "", propio: { claro: { type: "text/html", version: 1 } } });
  assert.equal(branding.logo, "horizontal");
  assert.equal(branding.subtitulo, DEFAULT_BRANDING.subtitulo);
  assert.equal(branding.etiqueta, "");
  assert.equal(branding.propio.claro, null);
  assert.equal(normalizeBranding({ logo: "propio" }).logo, "horizontal");
});

test("elige los archivos del logotipo por tema", () => {
  assert.match(logoSources(DEFAULT_BRANDING).oscuro, /fondo-oscuro/);
  const propio = normalizeBranding({ logo: "propio", propio: { claro: { type: "image/png", version: 7 } } });
  assert.deepEqual(logoSources(propio), { claro: "/api/branding/logo/claro?v=7", oscuro: "/api/branding/logo/claro?v=7", isotipo: false });
});

test("guarda, reemplaza y quita logotipos en la carpeta de datos", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "unsua-marca-"));
  try {
    assert.deepEqual(await readBranding(dir), normalizeBranding(DEFAULT_BRANDING));
    const saved = await saveBranding({ ...DEFAULT_BRANDING, logo: "propio", subtitulo: "Planta piloto" }, { claro: { bytes: PNG, type: "image/png" } }, dir);
    assert.equal(saved.logo, "propio");
    assert.equal((await readBranding(dir)).subtitulo, "Planta piloto");
    assert.deepEqual([...(await readLogo("claro", dir)).bytes], [...PNG]);
    assert.equal(await readLogo("oscuro", dir), null);
    const removed = await saveBranding({ ...saved, logo: "isotipo" }, { claro: null }, dir);
    assert.equal(removed.propio.claro, null);
    assert.deepEqual((await readdir(dir)).sort(), ["marca.json"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
