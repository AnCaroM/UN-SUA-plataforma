import assert from "node:assert/strict";
import test from "node:test";
import { leerNumero } from "../app/facturas/tipos.ts";

test("tariffs and kWh take a dot or a comma as decimal separator", () => {
  for (const [texto, valor] of [["956.8596", 956.8596], ["956,8596", 956.8596], ["956.", 956], ["57.7", 57.7], ["41478.2", 41478.2], ["0,0", 0], ["956.859", 956.859]]) assert.equal(leerNumero(texto), valor, texto);
});

test("pesos read dots as thousands like the printed bill", () => {
  for (const [texto, valor] of [["1.858.410", 1858410], ["903.275", 903275], ["-2", -2], ["−2", -2], ["1.858.410,5", 1858410.5], ["$ 135.491", 135491]]) assert.equal(leerNumero(texto, "pesos"), valor, texto);
});

test("empty is missing and anything else is not a number", () => {
  assert.equal(leerNumero(""), null);
  assert.equal(leerNumero("-"), null);
  assert.ok(Number.isNaN(leerNumero("abc")));
  assert.ok(Number.isNaN(leerNumero("9.56.85")));
});
