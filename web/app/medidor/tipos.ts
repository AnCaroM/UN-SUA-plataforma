// Forma de la respuesta de /api/medidor (unsua/medidor.py).

export type TipoMedidor = "convencional" | "bidireccional";
export type Exportacion = "sin_confirmar" | "retrocede" | "se_detiene";
export type TipoCargo = "fijo" | "variable" | "otro";

export type Medidor = {
  id: number; creado: number; tipo: TipoMedidor; marca: string; modelo: string; serie: string;
  anio: number | null; constante: number | null; exportacion: Exportacion | null; notas: string;
};

/** Energía calculada por UN-SUA sumando una muestra por minuto del SEC-C. */
export type Medido = {
  start: number; end: number; expectedMinutes: number; coveredMinutes: number; coverage: number | null; complete: boolean;
  importKwh: number | null; exportKwh: number | null; generationKwh: number | null; selfKwh: number | null; demandKwh: number | null;
};

export type Lectura = {
  id: number; medidor_id: number; timestamp: number; importacion_kwh: number; exportacion_kwh: number | null; nota: string; registrada: number;
  comparacion: { desde: number; avanceImportacion: number; avanceExportacion: number | null; medido: Medido } | null;
};

export type Cargo = { concepto: string; tipo: TipoCargo; valor: number };

export type Factura = {
  id: number; desde: string; hasta: string; lectura_anterior: number | null; lectura_actual: number | null;
  consumo_kwh: number; exportacion_kwh: number | null; tarifa_kwh: number; cargos: Cargo[];
  valor_excedentes: number | null; total: number; nota: string; registrada: number; actualizada: number;
  calculo: { energia: number; cargos: Record<TipoCargo, number>; componentes: number; sinExplicar: number; consumoSegunLecturas: number | null };
  unsua: Medido;
  ahorro: { kwh: number | null; tarifa: number; valor: number | null; cobertura: number | null };
};

export type Muestra = {
  timestamp: number; receivedAt: number | null;
  import_power_w: number; export_power_w: number; generation_power_w: number; demand_power_w: number; grid_power_w: number;
};

export type Vivo = {
  state: "active" | "error" | "stopped" | "no_attempts";
  sample: Muestra | null;
  lastAttempt: { timestamp: number; ok: boolean; error: string | null } | null;
  inverter: { timestamp: number; ac_power_w: number | null; status: number | null; todayEnergy: { value: number | null; reason: string | null } } | null;
  nearZeroW: number;
};

export type Registro = {
  desde: Lectura; medido: Medido;
  importacion: number | null; exportacion: number | null; alternativa: number | null;
};

export type Resumen = {
  now: number;
  medidor: Medidor | null;
  medidores: Pick<Medidor, "id" | "creado" | "tipo" | "marca" | "modelo">[];
  lecturas: Lectura[];
  registro: Registro | null;
  facturas: Factura[];
  periodoActual: { desde: number; medido: Medido; tarifa: number; tarifaDe: number; valor: number | null } | null;
  vivo: Vivo;
  primeraMuestra: number | null;
  calculando: number;
};

export const kwh = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const kwhFino = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 3 });
export const kw = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pesos = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
export const tarifa = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 2 });
export const porcentaje = new Intl.NumberFormat("es-CO", { style: "percent", maximumFractionDigits: 1 });
export const fechaHora = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const hora = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false });
const dia = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Fecha AAAA-MM-DD sin zona (las de una factura). */
export const fechaCorta = (iso: string) => dia.format(new Date(`${iso}T00:00:00Z`));
export const periodo = (desde: string, hasta: string) => `${fechaCorta(desde)} – ${fechaCorta(hasta)}`;
export const sinDato = (value: number | null | undefined, format: (v: number) => string) => value == null ? "Sin dato" : format(value);

/** Minutos sin muestra, en palabras: «3 h 12 min». */
export function duracion(minutos: number) {
  if (minutos < 60) return `${minutos} min`;
  const h = Math.floor(minutos / 60), m = minutos % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? `${d} d ${rh} h` : `${d} d`;
}

/** Bogotá es UTC−05:00 todo el año. */
export const localABogota = (value: string) => Math.floor(Date.parse(`${value}:00-05:00`) / 1000);
export const bogotaALocal = (seconds: number) => new Date((seconds - 18000) * 1000).toISOString().slice(0, 16);

export async function enviar(body: Record<string, unknown>): Promise<Resumen> {
  const response = await fetch("/api/medidor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? "No se pudo guardar");
  return result as Resumen;
}
