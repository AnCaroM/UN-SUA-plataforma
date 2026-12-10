// El formulario guarda lo que la persona escribe (texto) y lo convierte a Datos al revisar.
import { consumo, leerNumero, libre, sumarMeses, type Datos, type Linea } from "./tipos";

type Tipo = "t" | "n" | "d" | "m" | "h";
const grupo = (nombre: string, claves: string[], tipo: Tipo) => Object.fromEntries(claves.map(k => [`${nombre}.${k}`, tipo]));
const LECTURAS = ["anterior", "actual", "factor", "consumoMes", "prefacturado", "totalConsumo"];

export const CAMPOS: Record<string, Tipo> = {
  cuenta: "t", documento: "t", mes: "m", desde: "d", hasta: "d", tipoLiquidacion: "t", tipoLectura: "t", generacion: "h",
  ...grupo("cliente", ["nombre", "direccion", "municipio"], "t"),
  "historico.promedio": "n",
  ...grupo("activa", LECTURAS, "n"), ...grupo("reactiva", LECTURAS, "n"),
  ...grupo("tecnicos", ["nivelTension", "circuito", "grupo", "estrato", "claseServicio", "propiedadActivos", "iua", "carga", "ruta", "medidorActiva", "medidorReactiva"], "t"),
  ...grupo("liquidacion", ["valorUnitario", "kwhSubsidiados", "porcentaje", "valorVenta", "subsidioContribucion"], "n"),
  ...grupo("cu", ["g", "t", "d", "cv", "pr", "r", "cf", "cu", "costoDiario"], "n"),
  ...grupo("calidad", ["mes", "diu", "dium", "diug", "fiu", "fium", "fiug"], "n"),
  ...grupo("foes", ["consumo", "valorUnitario", "total"], "n"),
  "comercial.financiacion": "n", "comercial.cuotas": "n", "comercial.ultimoPago": "n", "comercial.fechaUltimoPago": "d",
  "meta.metaKwh": "n", "meta.kwhPenalizados": "n",
  totalPeriodo: "n", baseIva: "n", iva: "n", pagoOportuno: "d", suspension: "d", totalPagar: "n", nota: "t",
};

/** Valores en pesos: se muestran con puntos de miles al salir del campo. */
export const PESOS = new Set(["liquidacion.valorVenta", "liquidacion.subsidioContribucion", "cu.costoDiario", "foes.total", "comercial.financiacion", "comercial.ultimoPago", "totalPeriodo", "baseIva", "iva", "totalPagar"]);

/** Precios: llevan el símbolo $ delante. Incluye las tarifas en $/kWh. */
export const PRECIOS = new Set([...PESOS, "liquidacion.valorUnitario", "cu.g", "cu.t", "cu.d", "cu.cv", "cu.pr", "cu.r", "cu.cf", "cu.cu", "foes.valorUnitario"]);
export const esPrecio = (k: string) => PRECIOS.has(k) || /^(detalle|cartera|externos)\.\d+\.valor$/.test(k);

/** Cómo se lee lo escrito en un campo: en pesos el punto separa miles; en lo demás es decimal. */
export const modo = (k: string) => PESOS.has(k) || /^(detalle|cartera|externos)\.\d+\.valor$/.test(k) ? "pesos" as const : "decimal" as const;

export type LineaForm = { concepto: string; valor: string; auto?: "venta" | "contrib" };
export type Listas = "detalle" | "cartera" | "externos";
/** prev: viene de la factura anterior; auto: lo propone UN-SUA con lo que se escribió. */
export type Marca = "prev" | "auto";
export type Borrador = {
  campos: Record<string, string>;
  historico: string[];
  detalle: LineaForm[]; cartera: LineaForm[]; externos: LineaForm[];
  marcas: Record<string, Marca>;
  anteriorId: number | null;
};
export const HISTORICO = 5;

const leer = (obj: unknown, ruta: string): unknown => ruta.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
const texto = (v: unknown, tipo: Tipo) => v == null ? "" : tipo === "n" ? libre(v as number) : String(v);

export function vacio(mes = mesActual()): Borrador {
  const campos = Object.fromEntries(Object.keys(CAMPOS).map(k => [k, ""]));
  Object.assign(campos, { mes, "activa.factor": "1", tipoLiquidacion: "MENSUAL", tipoLectura: "Toma Exitosa" });
  return { campos, historico: Array(HISTORICO).fill(""), detalle: [{ concepto: "Valor factura periodo", valor: "" }, { concepto: "", valor: "" }], cartera: [], externos: [{ concepto: "", valor: "" }], marcas: {}, anteriorId: null };
}

export function mesActual() { const d = new Date(Date.now() - 5 * 3600e3); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; }

/** Una factura guardada, lista para editar. */
export function desdeDatos(d: Datos): Borrador {
  const campos = Object.fromEntries(Object.entries(CAMPOS).map(([k, t]) => [k, texto(leer(d, k), t)]));
  for (const k of PESOS) if (campos[k]) campos[k] = formatoPesos(campos[k]);
  const porMes = new Map(d.historico.meses.map(m => [m.mes, m.kwh]));
  const historico = Array.from({ length: HISTORICO }, (_, i) => texto(porMes.get(sumarMeses(d.mes, i - HISTORICO)), "n"));
  const lineas = (ls: Linea[]) => ls.map(l => ({ concepto: l.concepto, valor: l.valor == null ? "" : formatoPesos(libre(l.valor)) }));
  return { campos, historico, detalle: lineas(d.detalle), cartera: lineas(d.cartera), externos: lineas(d.externos), marcas: {}, anteriorId: null };
}

// Lo que casi nunca cambia de una factura a la siguiente.
const IGUALES = ["cuenta", "tipoLiquidacion", "tipoLectura", "cliente.nombre", "cliente.direccion", "cliente.municipio",
  "tecnicos.nivelTension", "tecnicos.circuito", "tecnicos.grupo", "tecnicos.estrato", "tecnicos.claseServicio", "tecnicos.propiedadActivos",
  "tecnicos.iua", "tecnicos.carga", "tecnicos.ruta", "tecnicos.medidorActiva", "tecnicos.medidorReactiva",
  "activa.factor", "reactiva.factor", "liquidacion.porcentaje", "liquidacion.kwhSubsidiados", "meta.metaKwh", "baseIva", "iva"];
export const AUTOMATICOS = ["activa.consumoMes", "activa.totalConsumo", "liquidacion.valorVenta", "liquidacion.subsidioContribucion", "totalPeriodo"];

/**
 * La factura siguiente a `a`: copia lo que no cambia, encadena lecturas, periodo,
 * mes e histórico, y deja propuestos los valores que se calculan. Los pesos y las
 * fechas de pago no se copian: cambian cada mes.
 */
export function siguiente(a: Datos, anteriorId: number): Borrador {
  const b = vacio(sumarMeses(a.mes, 1));
  const marcas: Record<string, Marca> = {};
  for (const k of IGUALES) { const v = texto(leer(a, k), CAMPOS[k]); if (v) { b.campos[k] = v; marcas[k] = "prev"; } }
  for (const k of ["baseIva", "iva"]) if (b.campos[k]) b.campos[k] = formatoPesos(b.campos[k]);
  b.campos.mes = sumarMeses(a.mes, 1); marcas.mes = "prev";
  b.campos.desde = a.hasta; marcas.desde = "prev";
  if (a.activa.actual != null) { b.campos["activa.anterior"] = libre(a.activa.actual); marcas["activa.anterior"] = "prev"; }
  if (a.reactiva.actual != null) { b.campos["reactiva.anterior"] = libre(a.reactiva.actual); marcas["reactiva.anterior"] = "prev"; }
  const conocidos = new Map(a.historico.meses.map(m => [m.mes, m.kwh]));
  conocidos.set(a.mes, consumo(a));
  b.historico = Array.from({ length: HISTORICO }, (_, i) => { const v = conocidos.get(sumarMeses(b.campos.mes, i - HISTORICO)); if (v != null) marcas[`historico.${i}`] = "prev"; return texto(v, "n"); });
  const nombres = (ls: Linea[]) => ls.filter(l => l.concepto).map(l => ({ concepto: l.concepto, valor: "" }) as LineaForm);
  b.detalle = nombres(a.detalle).map(l => ({ ...l, auto: /valor\s+factura/i.test(l.concepto) ? "venta" : /contribuc|subsid/i.test(l.concepto) ? "contrib" : undefined }));
  if (!b.detalle.length) b.detalle = [{ concepto: "Valor factura periodo", valor: "", auto: "venta" }];
  b.externos = nombres(a.externos);
  b.cartera = [];
  b.detalle.forEach((l, i) => { marcas[`detalle.${i}.concepto`] = "prev"; if (l.auto) marcas[`detalle.${i}.valor`] = "auto"; });
  b.externos.forEach((_, i) => { marcas[`externos.${i}.concepto`] = "prev"; });
  for (const k of AUTOMATICOS) marcas[k] = "auto";
  return { ...b, marcas, anteriorId };
}

export const formatoPesos = (s: string) => { const n = leerNumero(s, "pesos"); return n == null || Number.isNaN(n) ? s : n.toLocaleString("es-CO", { maximumFractionDigits: 2 }); };

/** Recalcula los valores que siguen marcados como propuestos. */
export function proponer(b: Borrador): Borrador {
  const auto = (k: string) => b.marcas[k] === "auto";
  if (!Object.values(b.marcas).includes("auto")) return b;
  const n = (k: string) => { const v = leerNumero(b.campos[k] ?? "", modo(k)); return v == null || Number.isNaN(v) ? null : v; };
  const campos = { ...b.campos };
  const ant = n("activa.anterior"), act = n("activa.actual"), fac = n("activa.factor") ?? 1;
  const cons = ant != null && act != null ? Math.round((act - ant) * fac * 1000) / 1000 : null;
  if (auto("activa.consumoMes")) campos["activa.consumoMes"] = cons == null ? "" : libre(cons);
  const consMes = leerNumero(campos["activa.consumoMes"]);
  const total = consMes == null || Number.isNaN(consMes) ? null : consMes + (n("activa.prefacturado") ?? 0);
  if (auto("activa.totalConsumo")) campos["activa.totalConsumo"] = total == null ? "" : libre(total);
  const tot = leerNumero(campos["activa.totalConsumo"]), vu = n("liquidacion.valorUnitario");
  const venta = tot != null && !Number.isNaN(tot) && vu != null ? Math.round(tot * vu) : null;
  if (auto("liquidacion.valorVenta")) campos["liquidacion.valorVenta"] = venta == null ? "" : formatoPesos(String(venta));
  const v = leerNumero(campos["liquidacion.valorVenta"], "pesos"), pct = n("liquidacion.porcentaje");
  const contrib = v != null && !Number.isNaN(v) && pct != null ? Math.round(v * pct / 100) : null;
  if (auto("liquidacion.subsidioContribucion")) campos["liquidacion.subsidioContribucion"] = contrib == null ? "" : formatoPesos(String(contrib));
  const sub = leerNumero(campos["liquidacion.subsidioContribucion"], "pesos");
  const detalle = b.detalle.map((l, i) => {
    if (b.marcas[`detalle.${i}.valor`] !== "auto" || !l.auto) return l;
    const x = l.auto === "venta" ? v : sub;
    return { ...l, valor: x == null || Number.isNaN(x) ? "" : formatoPesos(String(x)) };
  });
  if (auto("totalPeriodo")) {
    const valores = detalle.map(l => leerNumero(l.valor, "pesos"));
    campos.totalPeriodo = valores.some(x => x == null || Number.isNaN(x)) ? "" : formatoPesos(String(valores.reduce<number>((s, x) => s + (x as number), 0)));
  }
  return { ...b, campos, detalle };
}

/** Errores de escritura: campos con algo que no es un número o una fecha. */
export function malEscritos(b: Borrador): string[] {
  const out: string[] = [];
  for (const [k, t] of Object.entries(CAMPOS)) if (t === "n" && b.campos[k] && Number.isNaN(leerNumero(b.campos[k], modo(k)))) out.push(k);
  b.historico.forEach((v, i) => { if (v && Number.isNaN(leerNumero(v))) out.push(`historico.${i}`); });
  for (const lista of ["detalle", "cartera", "externos"] as const) b[lista].forEach((l, i) => { if (l.valor && Number.isNaN(leerNumero(l.valor, "pesos"))) out.push(`${lista}.${i}.valor`); });
  return out;
}

export function aDatos(b: Borrador): Datos {
  const out: Record<string, unknown> = {};
  for (const [k, t] of Object.entries(CAMPOS)) {
    const raw = (b.campos[k] ?? "").trim();
    const value = t === "n" ? (raw ? leerNumero(raw, modo(k)) : null) : t === "t" ? raw : raw || null;
    const partes = k.split(".");
    let o = out;
    for (const p of partes.slice(0, -1)) o = (o[p] ??= {}) as Record<string, unknown>;
    o[partes[partes.length - 1]] = typeof value === "number" && Number.isNaN(value) ? null : value;
  }
  const mes = b.campos.mes;
  (out.historico as Record<string, unknown>).meses = b.historico.map((v, i) => ({ mes: sumarMeses(mes, i - HISTORICO), kwh: v ? leerNumero(v) : null })).filter(m => m.kwh != null && !Number.isNaN(m.kwh));
  const lineas = (ls: LineaForm[]) => ls.map(l => ({ concepto: l.concepto.trim(), valor: l.valor ? leerNumero(l.valor, "pesos") : null })).filter(l => l.concepto || l.valor != null).map(l => ({ ...l, valor: l.valor != null && Number.isNaN(l.valor) ? null : l.valor }));
  out.detalle = lineas(b.detalle); out.cartera = lineas(b.cartera); out.externos = lineas(b.externos);
  return out as Datos;
}

/** Lo mínimo para guardar, como lo exige unsua/facturas.py. */
export function faltantes(d: Datos): string[] {
  const out: string[] = [];
  if (!d.mes) out.push("el mes de servicio");
  if (!d.desde || !d.hasta) out.push("el periodo de servicio");
  if (consumo(d) == null) out.push("el consumo");
  if (d.totalPagar == null) out.push("el total a pagar");
  return out;
}
