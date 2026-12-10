// Preguntas que el asistente sabe responder con sus siete herramientas, y el
// buscador del autocompletado. Sin dependencias de React para poder probarlo.

export type Tema = "ahora" | "energia" | "historico" | "comparar" | "vatimetro" | "factura" | "estado";
export type Sugerencia = { texto: string; tema: Tema };
export type Resultado = { texto: string; tema: Tema | "reciente"; marcas: [number, number][] };

export const TEMAS: Record<Tema, string> = {
  ahora: "Ahora",
  energia: "Energía",
  historico: "Histórico",
  comparar: "Comparar",
  vatimetro: "Vatímetro",
  factura: "Factura",
  estado: "Estado y equipo",
};

export const CATALOGO: Sugerencia[] = [
  { tema: "ahora", texto: "¿Cómo está la producción ahora?" },
  { tema: "ahora", texto: "¿Cuál es la potencia del inversor en este momento?" },
  { tema: "ahora", texto: "¿Cuánta energía llevamos generada hoy?" },
  { tema: "ahora", texto: "¿Cuál es la temperatura del inversor ahora?" },
  { tema: "energia", texto: "¿Cuánta energía se generó hoy?" },
  { tema: "energia", texto: "¿Cuánta energía se generó ayer?" },
  { tema: "energia", texto: "¿Cuánta energía se generó en los últimos 7 días?" },
  { tema: "energia", texto: "¿Cuánta energía se generó en los últimos 30 días?" },
  { tema: "energia", texto: "¿Qué día de esta semana se generó más energía?" },
  { tema: "historico", texto: "Muéstrame la potencia del inversor hoy" },
  { tema: "historico", texto: "Muéstrame la potencia del inversor ayer" },
  { tema: "historico", texto: "¿Cuál fue la potencia máxima de hoy?" },
  { tema: "historico", texto: "Muéstrame la temperatura del disipador hoy" },
  { tema: "historico", texto: "Muéstrame la potencia de los paneles (PV1 y PV2) hoy" },
  { tema: "historico", texto: "Muéstrame el voltaje de la red hoy" },
  { tema: "comparar", texto: "Compara la energía de hoy con la de ayer" },
  { tema: "comparar", texto: "Compara la temperatura de hoy con ayer" },
  { tema: "comparar", texto: "Compara la potencia media de hoy con la de ayer" },
  { tema: "comparar", texto: "Compara la demanda de hoy con la de ayer" },
  { tema: "vatimetro", texto: "¿Cuál fue la demanda de energía hoy?" },
  { tema: "vatimetro", texto: "Muéstrame la demanda de hoy" },
  { tema: "vatimetro", texto: "¿Cuánta potencia se está importando de la red ahora?" },
  { tema: "vatimetro", texto: "¿Se está exportando energía a la red?" },
  { tema: "vatimetro", texto: "Muéstrame la importación de la red hoy" },
  { tema: "estado", texto: "¿Hay alertas o problemas de comunicación?" },
  { tema: "estado", texto: "¿El inversor está comunicando bien?" },
  { tema: "estado", texto: "¿Qué equipo tiene la instalación?" },
  { tema: "estado", texto: "¿Qué variables puedes consultar?" },
  { tema: "estado", texto: "¿Qué no puedes hacer?" },
  { tema: "factura", texto: "¿En cuánto me va a llegar la factura este mes?" },
  { tema: "factura", texto: "¿Cuántos kWh llevo en este periodo de la factura?" },
  { tema: "factura", texto: "¿Cuánto he pagado de luz este año?" },
  { tema: "factura", texto: "¿En qué mes consumí más energía según las facturas?" },
  { tema: "factura", texto: "¿Cómo ha cambiado la tarifa del kWh en las facturas?" },
  { tema: "factura", texto: "¿Cuánto pagué en la factura de marzo?" },
  { tema: "vatimetro", texto: "¿Qué día de la semana consumo más electricidad?" },
  { tema: "vatimetro", texto: "¿A qué hora del día consumo más?" },
  { tema: "vatimetro", texto: "¿Cuánta energía consumió la casa en los últimos 7 días?" },
  { tema: "factura", texto: "¿Cuánto marcó el medidor en la última lectura?" },
  { tema: "factura", texto: "¿Cuántos kWh por día avanza el medidor entre lecturas?" },
  { tema: "factura", texto: "¿Coinciden las lecturas del medidor con lo que mide el SEC-C?" },
];

/** Las cuatro de la pantalla de inicio: una por tema principal. */
export const INICIO: Sugerencia[] = [
  { tema: "ahora", texto: "¿Cómo está la producción ahora?" },
  { tema: "energia", texto: "¿Cuánta energía se generó en los últimos 7 días?" },
  { tema: "historico", texto: "Muéstrame la potencia del inversor hoy" },
  { tema: "comparar", texto: "Compara la energía de hoy con la de ayer" },
];

/** Chips de la pantalla de inicio: etiqueta corta, pregunta completa al tocarla. */
export const CHIPS: Sugerencia[] = [
  { tema: "ahora", texto: "¿Cómo está la producción ahora?" },
  { tema: "energia", texto: "¿Cuánta energía se generó hoy?" },
  { tema: "energia", texto: "¿Cuánta energía se generó en los últimos 7 días?" },
  { tema: "vatimetro", texto: "¿Cuál fue la demanda de energía hoy?" },
  { tema: "comparar", texto: "Compara la energía de hoy con la de ayer" },
  { tema: "estado", texto: "¿Hay alertas o problemas de comunicación?" },
  { tema: "factura", texto: "¿En cuánto me va a llegar la factura este mes?" },
];

const CORTOS: Record<string, string> = {
  "¿En cuánto me va a llegar la factura este mes?": "Factura estimada",
  "¿Cómo está la producción ahora?": "Producción ahora",
  "¿Cuánta energía se generó hoy?": "Energía de hoy",
  "¿Cuánta energía se generó en los últimos 7 días?": "Últimos 7 días",
  "¿Cuánta energía se generó en los últimos 30 días?": "Últimos 30 días",
  "¿Cuál fue la demanda de energía hoy?": "Demanda de hoy",
  "Compara la energía de hoy con la de ayer": "Energía hoy vs. ayer",
  "Compara la demanda de hoy con la de ayer": "Demanda hoy vs. ayer",
  "Compara la potencia media de hoy con la de ayer": "Potencia hoy vs. ayer",
  "Muéstrame la potencia del inversor hoy": "Potencia de hoy",
  "¿Cuál fue la potencia máxima de hoy?": "Potencia máxima",
  "¿Hay alertas o problemas de comunicación?": "Alertas",
  "¿Qué variables puedes consultar?": "¿Qué puedes consultar?",
};
/** Etiqueta corta de un chip; la pregunta que se envía sigue siendo la completa. */
export const corto = (pregunta: string) => CORTOS[pregunta] ?? pregunta;

export const normalizar = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const PALABRA = /[\p{L}\p{N}]+/gu;
const palabras = (s: string) => [...s.matchAll(PALABRA)].map(m => ({ inicio: m.index!, texto: normalizar(m[0]) }));

/**
 * Una frase coincide si cada palabra escrita es el comienzo de alguna palabra
 * de la frase, en cualquier orden. Devuelve dónde resaltar y un puntaje: menos
 * es mejor (las palabras aparecen antes y en orden).
 */
export function coincide(consulta: string, texto: string): { marcas: [number, number][]; puntaje: number } | null {
  const buscadas = palabras(consulta).map(p => p.texto);
  if (!buscadas.length) return null;
  const propias = palabras(texto);
  const usadas = new Set<number>();
  const marcas: [number, number][] = [];
  let puntaje = 0, anterior = -1;
  for (const b of buscadas) {
    const i = propias.findIndex((p, j) => !usadas.has(j) && p.texto.startsWith(b));
    if (i < 0) return null;
    usadas.add(i);
    marcas.push([propias[i].inicio, propias[i].inicio + b.length]);
    puntaje += i + (i < anterior ? 3 : 0) + (propias[i].texto === b ? 0 : 0.5);
    anterior = i;
  }
  if (normalizar(texto).includes(normalizar(consulta.trim()))) puntaje -= 2;
  return { marcas: marcas.sort((a, b) => a[0] - b[0]), puntaje };
}

/** La pregunta pide una gráfica con esas palabras; si no, la respuesta es solo texto y la gráfica se ofrece. */
export const pideGrafica = (q: string) => /\b(grafic|dibuj|visualiz|chart|plot)/.test(normalizar(q));

/** Recientes primero (las que coinciden), luego el catálogo. Sin repetir frases. */
export function buscar(consulta: string, recientes: string[], limite = 6): Resultado[] {
  const vistos = new Set<string>();
  const salida: (Resultado & { puntaje: number })[] = [];
  const agregar = (texto: string, tema: Resultado["tema"], bono: number) => {
    const clave = normalizar(texto);
    if (vistos.has(clave)) return;
    const c = coincide(consulta, texto);
    if (!c || normalizar(texto) === normalizar(consulta.trim())) return;
    vistos.add(clave);
    salida.push({ texto, tema, marcas: c.marcas, puntaje: c.puntaje + bono });
  };
  for (const r of recientes) agregar(r, "reciente", -1);
  for (const s of CATALOGO) agregar(s.texto, s.tema, 0);
  return salida.sort((a, b) => a.puntaje - b.puntaje).slice(0, limite).map(({ texto, tema, marcas }) => ({ texto, tema, marcas }));
}

/** Preguntas para seguir, según lo que consultó la respuesta. Nunca repite una ya hecha. */
export function siguientes(herramientas: { name: string; arguments?: Record<string, unknown> }[], hechas: string[]): string[] {
  const nombres = new Set(herramientas.map(h => h.name));
  const variable = String(herramientas.find(h => h.name === "get_history")?.arguments?.variable ?? "");
  const opciones: string[] = [];
  if (nombres.has("get_current_status")) opciones.push("Muéstrame la potencia del inversor hoy", "¿Cuál fue la demanda de energía hoy?", "¿Cuánta energía se generó en los últimos 7 días?");
  if (nombres.has("get_energy")) opciones.push("Compara la energía de hoy con la de ayer", "¿Cuánta energía se generó en los últimos 30 días?", "Muéstrame la potencia del inversor hoy");
  if (nombres.has("get_history")) opciones.push(/demand|import|export/.test(variable) ? "Compara la demanda de hoy con la de ayer" : "¿Cuál fue la potencia máxima de hoy?", "Compara la potencia media de hoy con la de ayer", "¿Cómo está la producción ahora?");
  if (nombres.has("compare_periods")) opciones.push("¿Cuánta energía se generó en los últimos 7 días?", "Muéstrame la potencia del inversor hoy");
  if (nombres.has("get_consumption")) opciones.push("¿A qué hora del día consumo más?", "¿Qué día de la semana consumo más electricidad?", "¿Cuánta energía consumió la casa en los últimos 7 días?");
  if (nombres.has("get_meter_readings")) opciones.push("¿Coinciden las lecturas del medidor con lo que mide el SEC-C?", "¿En cuánto me va a llegar la factura este mes?", "¿Cuántos kWh por día avanza el medidor entre lecturas?");
  if (nombres.has("get_bills")) opciones.push("¿Cómo ha cambiado la tarifa del kWh en las facturas?", "¿En cuánto me va a llegar la factura este mes?", "¿En qué mes consumí más energía según las facturas?");
  if (nombres.has("estimate_bill")) opciones.push("¿Cuántos kWh llevo en este periodo de la factura?", "¿Hubo alertas esta semana?", "¿Cuánta energía se generó en los últimos 30 días?");
  if (nombres.has("get_anomalies") || nombres.has("get_system_info")) opciones.push("¿Cómo está la producción ahora?", "¿Qué variables puedes consultar?");
  if (!opciones.length) opciones.push(...INICIO.map(s => s.texto));
  const ya = new Set(hechas.map(normalizar));
  return [...new Set(opciones)].filter(o => !ya.has(normalizar(o))).slice(0, 3);
}
