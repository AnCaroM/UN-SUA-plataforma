// Revisiones de coherencia de una factura. No cambian los datos: solo avisan.
import { consumo, dias, fecha, numero, pesos, type Datos } from "./tipos";

export type Estado = "ok" | "aviso" | "mal" | "pend" | "info";
export type Comprobacion = { estado: Estado; texto: string; nota?: string };

const suma = (ls: { valor: number | null }[]) => ls.reduce((s, l) => s + (l.valor ?? 0), 0);
const cerca = (a: number, b: number, tolerancia: number) => Math.abs(a - b) <= tolerancia;

export function comprobar(d: Datos, anterior?: Datos | null): Comprobacion[] {
  const c: Comprobacion[] = [];
  const ok = (texto: string, nota?: string) => c.push({ estado: "ok", texto, nota });
  const aviso = (texto: string, nota?: string) => c.push({ estado: "aviso", texto, nota });
  const mal = (texto: string, nota?: string) => c.push({ estado: "mal", texto, nota });
  const cons = consumo(d);
  const n = d.desde && d.hasta ? dias(d.desde, d.hasta) : null;

  if (n == null) c.push({ estado: "pend", texto: "Falta el periodo de servicio." });
  else if (n < 1) mal("El periodo termina antes de empezar.");
  else if (n > 45) aviso(`Periodo de ${n} días.`, "Es más largo de lo normal. Compara por kWh/día, no por factura.");
  else if (d.desde.slice(0, 7) !== d.hasta.slice(0, 7)) ok(`Periodo de ${n} días, entre dos meses calendario.`, cons != null ? `Para comparar se usa el consumo por día (${numero(cons / n, 1)} kWh/día), sin asignarlo entero a un mes.` : undefined);
  else ok(`Periodo de ${n} días.`);

  if (anterior) {
    if (anterior.hasta !== d.desde) aviso(`El periodo empieza el ${fecha(d.desde)}; la factura anterior terminó el ${fecha(anterior.hasta)}.`, anterior.hasta < d.desde ? "Quedan días sin factura entre las dos." : "Las dos facturas se superponen.");
    if (anterior.activa.actual != null && d.activa.anterior != null && anterior.activa.actual !== d.activa.anterior) aviso(`La lectura anterior (${numero(d.activa.anterior)}) no es la actual de la factura anterior (${numero(anterior.activa.actual)}).`, "¿Cambió el medidor o EBSA corrigió la lectura?");
  }

  const a = d.activa;
  if (a.anterior != null && a.actual != null) {
    const dif = (a.actual - a.anterior) * (a.factor ?? 1);
    if (a.actual < a.anterior) mal(`La lectura actual (${numero(a.actual)}) es menor que la anterior (${numero(a.anterior)}).`, "¿Un dígito equivocado, o cambió el medidor?");
    else if (a.consumoMes != null) cerca(dif, a.consumoMes, 0.5) ? ok(`Lecturas: ${numero(dif)} kWh, igual al consumo del mes.`) : aviso(`Las lecturas dan ${numero(dif)} kWh; el consumo del mes dice ${numero(a.consumoMes)}.`, "Puede ser un ajuste o un consumo estimado. Se guarda lo que dice la factura.");
  }
  if (a.consumoMes != null && a.totalConsumo != null && !cerca(a.consumoMes + (a.prefacturado ?? 0), a.totalConsumo, 0.5)) aviso(`Consumo del mes${a.prefacturado ? " + prefacturado" : ""} no es igual al total consumo (${numero(a.totalConsumo)} kWh).`);

  const k = d.cu, partes = [k.g, k.t, k.d, k.cv, k.pr, k.r];
  if (partes.every(v => v != null) && k.cu != null) {
    const s = partes.reduce<number>((x, v) => x + (v as number), 0) + (k.cf ?? 0);
    cerca(s, k.cu, 0.05) ? ok(`G+T+D+CV+PR+R+CF = $ ${numero(s, 2)}, igual al CU.`) : aviso(`Los componentes suman $ ${numero(s, 2)}; el CU dice $ ${numero(k.cu, 4)}.`);
  }
  const l = d.liquidacion;
  if (l.valorUnitario != null && k.cu != null && !cerca(l.valorUnitario, k.cu, 0.01)) aviso(`El valor unitario ($ ${numero(l.valorUnitario, 4)}) no es el CU ($ ${numero(k.cu, 4)}).`);
  if (cons != null && l.valorUnitario != null && l.valorVenta != null) cerca(cons * l.valorUnitario, l.valorVenta, 1) ? ok(`${numero(cons)} kWh × $ ${numero(l.valorUnitario, 4)} = ${pesos(l.valorVenta)} de valor venta.`) : aviso(`Consumo × valor unitario da ${pesos(cons * l.valorUnitario)}; el valor venta dice ${pesos(l.valorVenta)}.`);
  if (l.valorVenta != null && l.porcentaje && l.subsidioContribucion != null) cerca(l.valorVenta * l.porcentaje / 100, l.subsidioContribucion, 1) ? ok(`${l.porcentaje} % de subsidio o contribución: ${pesos(l.subsidioContribucion)}.`) : aviso(`El ${l.porcentaje} % del valor venta es ${pesos(l.valorVenta * l.porcentaje / 100)}; la factura dice ${pesos(l.subsidioContribucion)}.`);

  const det = suma(d.detalle);
  if (d.totalPeriodo != null && d.detalle.length) cerca(det, d.totalPeriodo, 0.5) ? ok(`El detalle suma ${pesos(det)}, igual al total del periodo.`) : aviso(`El detalle suma ${pesos(det)}; el total del periodo dice ${pesos(d.totalPeriodo)}.`, `${det < d.totalPeriodo ? "Faltan" : "Sobran"} ${pesos(Math.abs(d.totalPeriodo - det))}: ¿falta o sobra una línea?`);
  const ajuste = d.detalle.find(x => /decena|redondeo/i.test(x.concepto));
  if (ajuste?.valor != null && Math.abs(ajuste.valor) >= 10) aviso(`El ajuste a la decena es de ${pesos(ajuste.valor)}.`, "Normalmente es de menos de $ 10.");

  const base = d.totalPeriodo ?? (d.detalle.length ? det : null);
  if (d.totalPagar == null) c.push({ estado: "pend", texto: "Falta el total a pagar." });
  else if (base != null) {
    const calc = base + suma(d.cartera) + suma(d.externos);
    cerca(calc, d.totalPagar, 0.5) ? ok(`Periodo + cartera + externos = ${pesos(d.totalPagar)}, igual al total a pagar.`) : aviso(`Periodo + cartera + externos = ${pesos(calc)}; el total a pagar dice ${pesos(d.totalPagar)}.`, d.iva ? "Si el IVA no está incluido en el total del periodo, súmalo como una línea." : "¿Falta algún cargo, como el alumbrado público?");
  }
  const pen = d.detalle.find(x => /penaliz/i.test(x.concepto));
  if (pen?.valor && d.totalPagar) c.push({ estado: "info", texto: `Penalización del programa de ahorro: ${pesos(pen.valor)} (${Math.round(pen.valor / d.totalPagar * 100)} % del total).`, nota: "Queda guardada como un cargo aparte." });

  const gen = d.generacion?.slice(0, 10);
  if (gen && d.hasta && gen < d.hasta) aviso("La fecha de generación es anterior al fin del periodo.");
  if (d.pagoOportuno && gen && d.pagoOportuno < gen) mal("El pago oportuno es anterior a la fecha de generación.");
  if (d.pagoOportuno && d.suspension && d.suspension < d.pagoOportuno) aviso("La suspensión es anterior al pago oportuno.");
  return c;
}

export const resumen = (cs: Comprobacion[]) => ({ avisos: cs.filter(x => x.estado === "aviso").length, errores: cs.filter(x => x.estado === "mal").length });
