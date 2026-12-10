import assert from "node:assert/strict";
import test from "node:test";
import { buscar, coincide, corto, pideGrafica, siguientes, CATALOGO, CHIPS, INICIO } from "../app/asistente/sugerencias.ts";

test("each typed word may start any word of the question, accents and case aside", () => {
  assert.ok(coincide("energ ayer", "¿Cuánta energía se generó ayer?"));
  assert.ok(coincide("ENERGIA", "¿Cuánta energía se generó hoy?"));
  assert.equal(coincide("energía xyz", "¿Cuánta energía se generó hoy?"), null);
  const { marcas } = coincide("pot hoy", "Muéstrame la potencia del inversor hoy");
  assert.deepEqual(marcas.map(([a, b]) => "Muéstrame la potencia del inversor hoy".slice(a, b)), ["pot", "hoy"]);
});

test("recent questions come first and nothing repeats", () => {
  const r = buscar("energ", ["¿Cuánta energía se generó ayer?"]);
  assert.equal(r[0].tema, "reciente");
  assert.equal(new Set(r.map(x => x.texto.toLowerCase())).size, r.length);
  assert.ok(r.length <= 6 && r.every(x => /energ/i.test(x.texto.normalize("NFD").replace(/\p{Diacritic}/gu, ""))));
});

test("an exact question is not suggested back, and empty input suggests nothing", () => {
  assert.ok(!buscar("¿Cómo está la producción ahora?", []).some(x => x.texto === "¿Cómo está la producción ahora?"));
  assert.deepEqual(buscar("   ", []), []);
});

test("follow-ups depend on what was consulted and skip what was asked", () => {
  const s = siguientes([{ name: "get_energy" }], ["Compara la energía de hoy con la de ayer"]);
  assert.ok(s.length > 0 && s.length <= 3 && !s.includes("Compara la energía de hoy con la de ayer"));
  assert.ok(siguientes([{ name: "get_history", arguments: { variable: "demand_power_w" } }], []).includes("Compara la demanda de hoy con la de ayer"));
});

test("the start screen only offers questions from the catalog", () => {
  for (const s of INICIO) assert.ok(CATALOGO.some(c => c.texto === s.texto));
});

test("a chart is shown at once only when the question asks for one", () => {
  for (const q of ["Muéstrame una gráfica de la demanda de hoy", "GRAFICO de energía", "dibuja la potencia de ayer", "visualiza la comparación"]) assert.ok(pideGrafica(q), q);
  for (const q of ["¿Cuál fue la demanda de energía hoy?", "Compara la energía de hoy con la de ayer", "Muéstrame la potencia del inversor hoy", "¿Cuánta energía se generó en los últimos 7 días?"]) assert.equal(pideGrafica(q), false, q);
});

test("chips show short labels for questions the assistant can answer", () => {
  for (const c of CHIPS) { assert.ok(CATALOGO.some(q => q.texto === c.texto), c.texto); assert.ok(corto(c.texto).length <= 22, corto(c.texto)); }
  const usadas = ["get_current_status", "get_energy", "get_history", "compare_periods", "get_anomalies"].flatMap(name => siguientes([{ name, arguments: { variable: "demand_power_w" } }], []));
  for (const q of usadas) assert.ok(corto(q).length <= 22, `${q} → ${corto(q)}`);
});
