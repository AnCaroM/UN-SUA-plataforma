// Forma de una factura de EBSA tal como la guarda unsua/facturas.py.

export type Linea = { concepto: string; valor: number | null };
export type Lecturas = { anterior: number | null; actual: number | null; factor: number | null; consumoMes: number | null; prefacturado: number | null; totalConsumo: number | null };

export type Datos = {
  cuenta: string; documento: string; mes: string; desde: string; hasta: string;
  tipoLiquidacion: string; tipoLectura: string; generacion: string | null;
  cliente: { nombre: string; direccion: string; municipio: string };
  historico: { meses: { mes: string; kwh: number | null }[]; promedio: number | null };
  activa: Lecturas; reactiva: Lecturas;
  tecnicos: { nivelTension: string; circuito: string; grupo: string; estrato: string; claseServicio: string; propiedadActivos: string; iua: string; carga: string; ruta: string; medidorActiva: string; medidorReactiva: string };
  liquidacion: { valorUnitario: number | null; kwhSubsidiados: number | null; porcentaje: number | null; valorVenta: number | null; subsidioContribucion: number | null };
  cu: { g: number | null; t: number | null; d: number | null; cv: number | null; pr: number | null; r: number | null; cf: number | null; cu: number | null; costoDiario: number | null };
  calidad: { mes: number | null; diu: number | null; dium: number | null; diug: number | null; fiu: number | null; fium: number | null; fiug: number | null };
  foes: { consumo: number | null; valorUnitario: number | null; total: number | null };
  comercial: { financiacion: number | null; cuotas: number | null; ultimoPago: number | null; fechaUltimoPago: string | null };
  detalle: Linea[]; cartera: Linea[]; externos: Linea[];
  totalPeriodo: number | null; baseIva: number | null; iva: number | null;
  pagoOportuno: string | null; suspension: string | null; totalPagar: number | null;
  meta: { metaKwh: number | null; kwhPenalizados: number | null };
  nota: string;
};

export type Archivo = { id: number; nombre: string; tipo: string; bytes: number; subido: number };
export type Factura = { id: number; datos: Datos; creada: number; actualizada: number; archivos: Archivo[]; cambios: number };
export type Resumen = { facturas: Factura[]; limites: { archivos: number; bytes: number; tipos: string[] }; id?: number };
export type Duplicado = { id: number; mes: string; desde: string; hasta: string; motivos: string[] };

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «noviembre de 2026» a partir de «2026-11». */
export const nombreMes = (mes: string) => { const [y, m] = mes.split("-").map(Number); return m ? `${MESES[m - 1]} de ${y}` : mes; };
export const mesCorto = (mes: string) => { const [y, m] = mes.split("-").map(Number); return m ? `${CORTOS[m - 1]}/${y}` : mes; };
export const sumarMeses = (mes: string, n: number) => { const [y, m] = mes.split("-").map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`; };
const dia = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const fecha = (iso: string | null | undefined) => iso ? dia.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : "—";
export const dias = (desde: string, hasta: string) => desde && hasta ? Math.round((Date.parse(hasta) - Date.parse(desde)) / 864e5) : null;
export const consumo = (d: Datos) => d.activa.totalConsumo ?? d.activa.consumoMes;

export const pesos = (n: number | null | undefined) => n == null ? "—" : `${n < 0 ? "−" : ""}$ ${Math.abs(Math.round(n)).toLocaleString("es-CO")}`;
export const numero = (n: number | null | undefined, decimales = 0) => n == null ? "—" : n.toLocaleString("es-CO", { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
/** Un número para editar, sin separador de miles: «41478», «956,8596». */
export const libre = (n: number | null | undefined) => n == null ? "" : n.toLocaleString("es-CO", { maximumFractionDigits: 4, useGrouping: false });

/**
 * Lee un número escrito a mano.
 * - «decimal» (tarifas, kWh, porcentajes): el punto o la coma son el separador decimal: «956.8596» = «956,8596».
 * - «pesos»: el punto separa miles y la coma es decimal, como en la factura: «1.858.410».
 * Un separador al final («956.») se acepta mientras se escribe. Devuelve NaN si no es un número.
 */
export function leerNumero(texto: string, modo: "decimal" | "pesos" = "decimal"): number | null {
  let s = texto.trim().replace(/[$\s]/g, "").replace(/^[−–]/, "-");
  if (!s || s === "-") return null;
  s = s.replace(/[.,]$/, "");
  const puntos = (s.match(/\./g) ?? []).length, comas = (s.match(/,/g) ?? []).length;
  let normal: string;
  if (puntos && comas) {
    // Con los dos, el último que aparece es el decimal: «1.858.410,5» o «1,858,410.5».
    const decimal = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    normal = s.replaceAll(decimal === "," ? "." : ",", "").replace(decimal, ".");
  } else if (modo === "pesos") normal = comas === 1 ? s.replace(",", ".") : s.replace(/\./g, "");
  else if (puntos > 1 || comas > 1) normal = /^-?\d{1,3}([.,]\d{3})+$/.test(s) ? s.replace(/[.,]/g, "") : "x";
  else normal = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(normal)) return NaN;
  return Number(normal);
}

export async function enviar<T = Resumen>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/facturas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "No se pudo guardar");
  return result as T;
}

export async function subirArchivo(facturaId: number, archivo: File): Promise<Resumen> {
  const form = new FormData();
  form.set("factura_id", String(facturaId));
  form.set("archivo", archivo);
  const response = await fetch("/api/facturas/archivo", { method: "POST", body: form });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `No se pudo subir ${archivo.name}`);
  return result as Resumen;
}
