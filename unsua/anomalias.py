"""Detector de anomalías de UN-SUA: reglas explicables sobre las lecturas guardadas.

Cada regla dice en qué se basa (norma, código del equipo, historial propio o
satélite) y, si no tiene datos suficientes, queda «sin evaluar» con el motivo:
nunca se informa «sin alertas» de algo que no se evaluó. Los minutos marcados se
agrupan en episodios (se unen si los separan 5 minutos o menos) y cada regla
exige una duración mínima. No son diagnósticos ni instrucciones eléctricas.
Solo lectura: abre la base con `reader()` y nunca habla con los equipos.
Detalle de cada regla y sus referencias: docs/anomalias.md.
"""
import argparse
import json
import statistics
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path

from . import irradiancia, sajfallas
from .saj import DB, INTERVAL, ZONE, reader

SEVERIDADES = ("info", "warning", "alert")
HUECO = 300                 # minutos marcados separados por ≤ 5 min forman un episodio
BASE_DIAS = 14              # historial previo para las reglas que comparan contra lo propio
MAX_VENTANA = 30 * 86400
MAX_EVENTOS = 300
# Franja en que el R6 siempre opera en Tunja (5,5° N): amanece hacia las 5:45 y anochece hacia las 17:50 todo el año.
HORAS_SOL = (7, 17)

# Tensión nominal 120 V fase–neutro. CREG 024 de 2005: 90–110 % por más de 1 minuto.
V_MIN, V_MAX = 108.0, 132.0
V_DESCONEXION_BAJA, V_DESCONEXION_ALTA = 102.0, 138.0   # 0,85 y 1,15 pu (Acuerdo de Protecciones del CNO)
F_MIN, F_MAX = 59.8, 60.2
GFCI_MA = 30
NE_V = 10.0
DISIPADOR_C = 60.0

REGLAS = {
    "sin_datos": ("Lecturas sin guardar", "captura",
                  "El recolector intenta leer cada minuto. Se avisa cuando faltan lecturas 10 minutos o más, de todos los equipos o solo del inversor entre las 7:00 y las 17:00; desde 2 horas es una alerta.", None),
    "falla_inversor": ("Fallas reportadas por el inversor", "código del equipo",
                       "Estado 3 o palabras de falla 0x6014–0x6019, traducidas con el protocolo Modbus SAJ v7.2, sección 4.5.1. Desde 30 minutos de falla en un día es una alerta.",
                       "https://github.com/wimb0/saj_modbus/blob/main/map-modbus-communication-protocol-saj-r5-r6-c6.pdf"),
    "contador_errores": ("Errores nuevos en el contador del inversor", "código del equipo",
                         "Sube el contador de errores del inversor (0x600F) sin una falla visible en las lecturas guardadas.", None),
    "tension_red": ("Tensión de la red", "norma",
                    "CREG 024 de 2005: la tensión no debe salir del 90–110 % de la nominal (108–132 V) por más de 1 minuto. Por debajo de 102 V (0,85 pu) los inversores deben desconectarse (Acuerdo de Protecciones del CNO).",
                    "https://gestornormativo.creg.gov.co/gestor/entorno/docs/resolucion_creg_0024_2005.htm"),
    "frecuencia_red": ("Frecuencia de la red", "norma",
                       "Código de Operación (CREG 025 de 1995): 59,8–60,2 Hz.",
                       "https://gestornormativo.creg.gov.co/gestor/entorno/docs/concepto_creg_0002380_2010.htm"),
    "strings_pv": ("Equilibrio entre los strings PV1 y PV2", "tu propio historial",
                   "Razón de corrientes PV2/PV1 por hora del día frente a los 14 días anteriores, con puntaje robusto (mediana y MAD) mayor que 3,5 durante 30 minutos o más.",
                   "https://www.itl.nist.gov/div898/handbook/eda/section3/eda35h.htm"),
    "produccion_dia": ("Producción del día frente a la radiación", "satélite e historial",
                       "kWh del día divididos por la radiación satelital del día, frente a la mediana de los 14 días anteriores. Se avisa por debajo del 70 % en días con 2 kWh/m² o más.",
                       "https://open-meteo.com/en/docs/satellite-radiation-api"),
    "corriente_residual": ("Corriente residual", "norma",
                           "IEC 62109-2: un salto de 30 mA en la corriente residual hace que el inversor se desconecte.", None),
    "neutro_tierra": ("Tensión entre neutro y tierra", "umbral de diseño",
                      "No hay norma con un número: más de 10 V entre neutro y tierra es poco habitual y conviene revisarlo con un electricista.", None),
    "temperatura": ("Temperatura del disipador", "manual del equipo",
                    "SAJ no publica un límite para el disipador. El manual del R6 indica reducción de potencia entre 45 y 60 °C de ambiente; como referencia se informa desde 60 °C en el disipador durante 5 minutos.", None),
    "consumo_base": ("Consumo de base de la noche", "tu propio historial",
                     "Mínimo de la demanda de 00:00 a 05:00 frente a la mediana de las 14 noches anteriores; se avisa si sube 30 % y 100 W o más durante 3 noches seguidas.",
                     "https://www.nrdc.org/resources/home-idle-load-devices-wasting-huge-amounts-electricity-when-not-active-use"),
}

INVERSOR = ["status", "error_count", "pv1_current_a", "pv2_current_a", "residual_current_ma", "neutral_earth_v",
            "heatsink_temperature_c", "daily_energy_kwh", *[f"fault_word_{i}" for i in range(1, 7)]]
VATIMETRO = [*[f"meter_l{i}_voltage_v" for i in (1, 2, 3)], *[f"meter_l{i}_frequency_hz" for i in (1, 2, 3)], "demand_power_w"]
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


# ---------- utilidades ----------

def minuscula(texto):
    """Primera letra en minúscula, sin tocar siglas como L2."""
    return texto[:1].lower() + texto[1:]


def local(t):
    return datetime.fromtimestamp(t, ZONE)


def cuando(t):
    d = local(t)
    return f"{d.day} {MESES[d.month - 1]} {d:%H:%M}"


def duracion(segundos):
    m = max(1, round(segundos / 60))
    if m < 60:
        return f"{m} min"
    h, m = divmod(m, 60)
    if h < 24:
        return f"{h} h {m} min" if m else f"{h} h"
    d, h = divmod(h, 24)
    return f"{d} d {h} h" if h else f"{d} d"


def num(x, dec=1):
    return f"{x:,.{dec}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def tabla(con, nombre):
    return bool(con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (nombre,)).fetchone())


def cargar(con, nombre, claves, a, b):
    if not tabla(con, nombre):
        return []
    cols = ",".join(f"json_extract(payload,'$.values.{k}')" for k in claves)
    return [{"t": r[0], **dict(zip(claves, r[1:]))} for r in
            con.execute(f"SELECT timestamp,{cols} FROM {nombre} WHERE timestamp>=? AND timestamp<? ORDER BY timestamp", (a, b))]


def intentos(con, nombre, a, b):
    if not tabla(con, nombre):
        return []
    return con.execute(f"SELECT timestamp, ok, error FROM {nombre} WHERE timestamp>=? AND timestamp<? ORDER BY timestamp", (a, b)).fetchall()


def agrupar(muestras, entra, sigue=None, hueco=HUECO):
    """Episodios de muestras marcadas. `entra` abre o continúa uno; `sigue`, más laxa,
    solo lo continúa (histéresis). Se unen si los separa `hueco` segundos o menos."""
    sigue = sigue or entra
    episodios, actual = [], None
    for m in muestras:
        activo = actual is not None and m["t"] - actual[-1]["t"] <= hueco + INTERVAL
        if entra(m) or (activo and sigue(m)):
            if activo:
                actual.append(m)
            else:
                actual = [m]
                episodios.append(actual)
    return episodios


def evento(regla, severidad, titulo, detalle, inicio, fin, fuente, variable=None, valor=None, umbral=None, en_curso=False):
    nombre, base, referencia, enlace = REGLAS[regla]
    return {"id": f"{regla}-{inicio}", "regla": regla, "severidad": severidad, "titulo": titulo, "detalle": detalle,
            "inicio": inicio, "fin": fin, "inicio_iso": local(inicio).isoformat(), "fin_iso": local(fin).isoformat(),
            "minutos": round((fin - inicio) / 60), "en_curso": en_curso, "fuente": fuente, "base": base,
            "variable": variable, "valor_pico": valor, "umbral": umbral, "referencia": enlace}


def estado(regla, evaluada, motivo=None):
    nombre, base, criterio, enlace = REGLAS[regla]
    return {"id": regla, "nombre": nombre, "base": base, "criterio": criterio, "referencia": enlace,
            "estado": "evaluada" if evaluada else "sin_evaluar", "motivo": motivo}


def robusto(valores):
    """(mediana, MAD) con un piso para que una serie muy estable no dispare por ruido."""
    med = statistics.median(valores)
    mad = statistics.median(abs(v - med) for v in valores)
    return med, max(mad, abs(med) * 0.02, 1e-6)


# ---------- reglas ----------

def r_sin_datos(inv, met, int_inv, int_met, a, b, ahora):
    # Antes de existir el vatímetro las noches no tienen lecturas: no se evalúa ese tramo.
    desde = max(a, int_met[0][0]) if int_met else None
    if desde is None:
        return [], estado("sin_datos", False, "La captura del vatímetro (que lee también de noche) aún no tiene intentos en este periodo.")
    hechos = sorted({m["t"] for m in inv + met if m["t"] >= desde - INTERVAL})
    eventos, previo = [], desde - INTERVAL
    fin_ventana = min(b, ahora - 2 * INTERVAL)
    for t in [*hechos, None]:
        tope = fin_ventana if t is None else t
        if tope - previo - INTERVAL >= 600:
            ini, fin = previo + INTERVAL, tope
            errores = Counter(e for ts, ok, e in [*int_inv, *int_met] if ini <= ts < fin and not ok and e)
            n_int = sum(1 for ts, *_ in [*int_inv, *int_met] if ini <= ts < fin)
            if not n_int:
                causa = "No hubo intentos de lectura: el recolector estaba detenido o la Raspberry apagada o sin red."
            elif any("SEC-C" in e for e in errores):
                causa = f"El recolector no pudo conectarse con el SEC-C ({n_int} intentos fallidos)."
            else:
                causa = f"Los equipos no respondieron ({n_int} intentos fallidos; error más frecuente: {errores.most_common(1)[0][0] if errores else 'sin detalle'})."
            en_curso = t is None
            eventos.append(evento("sin_datos", "alert" if fin - ini >= 7200 else "warning",
                                  "Sin lecturas" + (" (sigue)" if en_curso else ""),
                                  f"No se guardaron lecturas durante {duracion(fin - ini)}, desde {cuando(ini)}. {causa}",
                                  ini, fin, "captura", en_curso=en_curso))
        if t is not None:
            previo = t
    eventos += r_sin_inversor(inv, met, int_inv, a, b, ahora, eventos)
    return eventos, estado("sin_datos", True)


def r_sin_inversor(inv, met, int_inv, a, b, ahora, huecos):
    """Huecos del inversor en horas de sol, aunque el vatímetro responda. El detalle dice si el vatímetro leyó
    en ese tramo: sin sus lecturas (p. ej. antes de que empezara su captura) no se sabe si fallaba solo el inversor.

    De noche el R6 no contesta y eso es normal, así que solo se mira la franja HORAS_SOL.
    Los tramos que ya cubre un hueco de todas las lecturas (`huecos`) no se repiten."""
    if not int_inv:
        return []
    desde, hasta = max(a, int_inv[0][0]), min(b, ahora - 2 * INTERVAL)
    tiempos = sorted(m["t"] for m in inv)
    eventos, dia = [], local(desde).date()
    while (w0 := int(datetime.combine(dia, datetime.min.time(), ZONE).timestamp()) + HORAS_SOL[0] * 3600) < hasta:
        w0, w1 = max(w0, desde), min(w0 + (HORAS_SOL[1] - HORAS_SOL[0]) * 3600, hasta)
        dia += timedelta(days=1)
        if w1 - w0 < 600:
            continue
        previo = max([t for t in tiempos if t < w0] + [w0 - INTERVAL])
        for t in [*[t for t in tiempos if w0 <= t < w1], None]:
            tope = w1 if t is None else t
            ini, fin = max(previo + INTERVAL, w0), tope
            if fin - ini >= 600 and not any(h["inicio"] < fin and h["fin"] > ini for h in huecos):
                fallidos = [(ts, e) for ts, ok, e in int_inv if ini <= ts < fin and not ok]
                errores = Counter(e for _, e in fallidos if e)
                if not any(ini <= ts < fin for ts, *_ in int_inv):
                    causa = "El recolector no intentó leer el inversor."
                else:
                    causa = f"{len(fallidos)} intentos fallidos; error más frecuente: {errores.most_common(1)[0][0] if errores else 'sin detalle'}."
                en_curso = t is None and w1 == hasta
                vatimetro = sum(1 for m in met if ini <= m["t"] < fin)
                if 2 * vatimetro * INTERVAL >= fin - ini:
                    otro = "el vatímetro sí respondió"
                elif vatimetro:
                    otro = "el vatímetro respondió solo en parte"
                else:
                    otro = "tampoco hay lecturas del vatímetro en ese tramo"
                eventos.append(evento("sin_datos", "alert" if fin - ini >= 7200 else "warning",
                                      "Sin lecturas del inversor" + (" (sigue)" if en_curso else ""),
                                      f"El inversor no entregó lecturas durante {duracion(fin - ini)}, desde {cuando(ini)}, en horas en que "
                                      f"siempre está operando; {otro}. {causa}",
                                      ini, fin, "inversor", en_curso=en_curso))
            if t is not None:
                previo = t
    return eventos


def tension_en(met, fase, ini, fin):
    vals = [m[f"meter_l{fase}_voltage_v"] for m in met if ini - 120 <= m["t"] <= fin + 120 and m.get(f"meter_l{fase}_voltage_v") is not None]
    return min(vals) if vals else None


def r_falla_inversor(inv, met):
    if not inv:
        return [], estado("falla_inversor", False, "No hay lecturas del inversor en este periodo.")
    palabras = [f"fault_word_{i}" for i in range(1, 7)]
    eps = agrupar(inv, lambda m: m.get("status") == 3 or any(m.get(p) for p in palabras))
    por_dia = defaultdict(int)
    for ep in eps:
        por_dia[local(ep[0]["t"]).date()] += len(ep)
    eventos = []
    for ep in eps:
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        codigos = {}
        for m in ep:
            for f in sajfallas.decodificar([m.get(p) for p in palabras]):
                codigos.setdefault(f["codigo"], f)
        partes = [f"Err{c:02d} {f['texto']} ({f['registro']}, bit {f['bit']})" for c, f in sorted(codigos.items())]
        detalle = f"El inversor reportó falla durante {duracion(fin - ini)}."
        detalle += f" Códigos del equipo: {'; '.join(partes)}." if partes else " Sin código en las palabras de falla (solo estado 3)."
        cruce = []
        for c in codigos:
            fase = sajfallas.BAJA_TENSION.get(c)
            v = tension_en(met, fase, ini, fin) if fase else None
            if v is not None:
                cruce.append(f"el vatímetro midió {num(v)} V en L{fase}")
        if cruce:
            detalle += " En esos minutos " + " y ".join(dict.fromkeys(cruce)) + "."
        larga = por_dia[local(ini).date()] >= 30
        if larga and (codigos or len(ep) > 3):
            detalle += " Ese día sumó 30 minutos o más de falla."
        titulo = "Falla del inversor" + (f": {minuscula(codigos[min(codigos)]['texto'])}" if len(codigos) == 1 else "")
        importante = bool(codigos) or len(ep) > 3   # estado 3 sin código y breve: típico al arrancar
        sev = ("alert" if larga else "warning") if importante else "info"
        eventos.append(evento("falla_inversor", sev, titulo, detalle, ini, fin, "inversor",
                              variable="status", valor=sorted(codigos) or None))
    return eventos, estado("falla_inversor", True)


def r_contador(inv, fallas):
    con_valor = [m for m in inv if m.get("error_count") is not None]
    if len(con_valor) < 2:
        return [], estado("contador_errores", False, "Faltan lecturas del contador de errores.")
    subidas = [{"t": m["t"], "de": p["error_count"], "a": m["error_count"]} for p, m in zip(con_valor, con_valor[1:]) if m["error_count"] > p["error_count"]]
    eventos = []
    for ep in agrupar(subidas, lambda s: True, hueco=600):
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        nuevos = ep[-1]["a"] - ep[0]["de"]
        junto = next((f for f in fallas if f["inicio"] - 300 <= ini <= f["fin"] + 300), None)
        texto = f"El contador de errores del inversor subió de {ep[0]['de']} a {ep[-1]['a']} (+{nuevos})."
        if junto:
            junto["detalle"] += " " + texto
            continue
        eventos.append(evento("contador_errores", "info", f"{nuevos} error{'es' if nuevos != 1 else ''} nuevo{'s' if nuevos != 1 else ''} en el inversor",
                              texto + " Las lecturas guardadas no muestran la falla: pudo ocurrir entre lecturas o mientras no había datos.",
                              ini, fin, "inversor", variable="error_count", valor=ep[-1]["a"]))
    return eventos, estado("contador_errores", True)


def r_tension(met):
    """Un evento por día con todos los episodios fuera de 108–132 V (más de 1 minuto cada uno)."""
    claves = [f"meter_l{i}_voltage_v" for i in (1, 2, 3)]
    if not any(m.get(k) is not None for m in met for k in claves):
        return [], estado("tension_red", False, "No hay tensiones del vatímetro en este periodo.")
    fuera = lambda lo, hi: lambda m: any(m.get(k) is not None and not lo <= m[k] <= hi for k in claves)
    por_dia = defaultdict(list)
    for ep in agrupar(met, fuera(V_MIN, V_MAX), fuera(V_MIN + 1, V_MAX - 1)):
        if len(ep) < 2:   # CREG: más de 1 minuto
            continue
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        fases = {}
        for i, k in enumerate(claves, 1):
            vals = [m[k] for m in ep if m.get(k) is not None]
            if vals and min(vals) < V_MIN:
                fases[f"L{i}"] = min(vals)
            if vals and max(vals) > V_MAX:
                fases[f"L{i}"] = max(vals)
        por_dia[local(ini).date()].append({"inicio": ini, "fin": fin, "minutos": round((fin - ini) / 60), "fases": fases})
    eventos = []
    for dia, eps in sorted(por_dia.items()):
        extremos = {}
        for e in eps:
            for fase, v in e["fases"].items():
                if fase not in extremos or abs(v - 120) > abs(extremos[fase][0] - 120):
                    extremos[fase] = (v, e["inicio"])
        baja = any(v < V_MIN for v, _ in extremos.values())
        alta = any(v > V_MAX for v, _ in extremos.values())
        grave = any(v < V_DESCONEXION_BAJA or v > V_DESCONEXION_ALTA for v, _ in extremos.values())
        total = sum(e["minutos"] for e in eps)
        peor_fase, (peor, cuando_peor) = max(extremos.items(), key=lambda x: abs(x[1][0] - 120))
        partes = "; ".join(f"{fase} {num(v)} V a las {local(t):%H:%M}" for fase, (v, t) in sorted(extremos.items()))
        veces = f"{len(eps)} vez" if len(eps) == 1 else f"{len(eps)} veces"
        detalle = (f"La tensión salió del rango permitido (108–132 V) {veces}, {duracion(total * 60)} en total. "
                   f"Valores extremos: {partes}.")
        if grave:
            detalle += " Llegó al nivel en que los inversores deben desconectarse (por debajo de 102 V o por encima de 138 V)."
        titulo = "Tensión baja en la red" if baja and not alta else "Tensión alta en la red" if alta and not baja else "Tensión fuera de rango en la red"
        ev = evento("tension_red", "alert" if grave else "warning", titulo, detalle, eps[0]["inicio"], eps[-1]["fin"], "vatimetro",
                    variable=f"meter_l{peor_fase[1]}_voltage_v", valor=peor, umbral=[V_MIN, V_MAX])
        ev.update(minutos=total, episodios=eps)
        eventos.append(ev)
    return eventos, estado("tension_red", True)


def r_frecuencia(met):
    def f(m):
        return next((m[k] for k in ("meter_l1_frequency_hz", "meter_l2_frequency_hz", "meter_l3_frequency_hz") if m.get(k)), None)
    if not any(f(m) for m in met):
        return [], estado("frecuencia_red", False, "No hay frecuencia del vatímetro en este periodo.")
    fuera = lambda lo, hi: lambda m: f(m) is not None and not lo <= f(m) <= hi
    eventos = []
    for ep in agrupar(met, fuera(F_MIN, F_MAX), fuera(F_MIN + .02, F_MAX - .02)):
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        vals = [f(m) for m in ep]
        pico = max(vals, key=lambda v: abs(v - 60))
        eventos.append(evento("frecuencia_red", "warning", "Frecuencia de la red fuera de rango",
                              f"La frecuencia llegó a {num(pico, 2)} Hz durante {duracion(fin - ini)} (rango 59,8–60,2 Hz).",
                              ini, fin, "vatimetro", variable="meter_l1_frequency_hz", valor=pico, umbral=[F_MIN, F_MAX]))
    return eventos, estado("frecuencia_red", True)


def r_strings(inv, a):
    validas = [m for m in inv if m.get("status") == 2 and (m.get("pv1_current_a") or 0) >= .5 and (m.get("pv2_current_a") or 0) >= .5]
    for m in validas:
        m["_razon"] = m["pv2_current_a"] / m["pv1_current_a"]
    por_hora = defaultdict(list)
    for m in validas:
        por_hora[local(m["t"]).hour].append(m)
    stats_cache = {}

    def puntaje(m):
        d = local(m["t"])
        llave = (d.date(), d.hour)
        if llave not in stats_cache:
            ini = datetime.combine(d.date() - timedelta(days=BASE_DIAS), datetime.min.time(), ZONE).timestamp()
            fin = datetime.combine(d.date(), datetime.min.time(), ZONE).timestamp()
            base = [x["_razon"] for x in por_hora[d.hour] if ini <= x["t"] < fin]
            stats_cache[llave] = robusto(base) if len(base) >= 30 and len({local(x["t"]).date() for x in por_hora[d.hour] if ini <= x["t"] < fin}) >= 7 else None
        s = stats_cache[llave]
        return None if s is None else .6745 * (m["_razon"] - s[0]) / s[1]

    ventana = [m for m in validas if m["t"] >= a]
    for m in ventana:
        m["_m"] = puntaje(m)
    if not any(m["_m"] is not None for m in ventana):
        return [], estado("strings_pv", False, "Hace falta historial de al menos 7 días con ambos strings produciendo antes de cada hora evaluada.")
    eventos = []
    for ep in agrupar(ventana, lambda m: m["_m"] is not None and abs(m["_m"]) > 3.5, lambda m: m["_m"] is not None and abs(m["_m"]) > 3):
        if len(ep) < 30:
            continue
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        razon = statistics.median(m["_razon"] for m in ep)
        baja = razon < 1 and statistics.median(m["_m"] for m in ep) < 0
        quien = "PV2" if baja else "PV1"
        eventos.append(evento("strings_pv", "warning", f"{quien} rindió menos que lo habitual frente al otro string",
                              f"Durante {duracion(fin - ini)} la corriente de PV2 fue {num(razon, 2)} veces la de PV1, lejos de lo habitual a esa hora en los 14 días anteriores. Puede ser sombra, suciedad o un problema en {quien}.",
                              ini, fin, "inversor", variable="pv2_current_a", valor=round(razon, 3)))
    return eventos, estado("strings_pv", True)


def kwh_por_dia(inv, hoy):
    """kWh del contador diario solo en días cuya última lectura es de las 16:30 o después."""
    dias = defaultdict(list)
    for m in inv:
        if m.get("daily_energy_kwh") is not None:
            dias[local(m["t"]).date()].append(m)
    resultado = {}
    for d, ms in dias.items():
        ultima = local(ms[-1]["t"])
        if d < hoy and (ultima.hour, ultima.minute) >= (16, 30):
            resultado[d] = max(m["daily_energy_kwh"] for m in ms)
    return resultado


def r_produccion(inv, a, b, ahora, sitio, radiacion):
    if sitio is None:
        return [], estado("produccion_dia", False, "Falta la ubicación de la planta (data/ubicacion.json) para pedir la radiación satelital.")
    hoy = local(ahora).date()
    inicio = local(a).date() - timedelta(days=BASE_DIAS)
    try:
        rad = radiacion(inicio, local(b - 1).date(), hoy, sitio)
    except irradiancia.IrradianciaError as exc:
        return [], estado("produccion_dia", False, str(exc))
    kwh = kwh_por_dia(inv, hoy)
    razones = {d: kwh[d] / rad[d.isoformat()] for d in kwh if rad.get(d.isoformat(), 0) >= 1}
    eventos, evaluados = [], 0
    for d in sorted(razones):
        if d < local(a).date():
            continue
        base = [r for x, r in razones.items() if d - timedelta(days=BASE_DIAS) <= x < d]
        if len(base) < 5:
            continue
        evaluados += 1
        med, h = statistics.median(base), rad[d.isoformat()]
        if h >= 2 and razones[d] < .7 * med:
            ini = int(datetime.combine(d, datetime.min.time(), ZONE).timestamp())
            eventos.append(evento("produccion_dia", "info", "Producción baja para la radiación del día",
                                  f"El inversor produjo {num(kwh[d])} kWh con {num(h, 2)} kWh/m² de radiación (satélite). Con la relación habitual de los 14 días anteriores habrían sido unos {num(med * h)} kWh. {irradiancia.ATRIBUCION}.",
                                  ini, ini + 86400, "satelite", variable="daily_energy_kwh", valor=kwh[d], umbral=round(.7 * med * h, 2)))
    if not evaluados:
        return eventos, estado("produccion_dia", False, "Aún no hay 5 días previos completos con producción y radiación satelital para comparar.")
    return eventos, estado("produccion_dia", True)


def r_umbral(regla, inv, clave, limite, severidad, titulo, texto, minimo=1, unidad=""):
    vals = [m for m in inv if m.get(clave) is not None]
    if not vals:
        return [], estado(regla, False, "No hay lecturas de esta variable en el periodo.")
    eventos = []
    for ep in agrupar(vals, lambda m: abs(m[clave]) >= limite):
        if len(ep) < minimo:
            continue
        ini, fin = ep[0]["t"], ep[-1]["t"] + INTERVAL
        pico = max((m[clave] for m in ep), key=abs)
        eventos.append(evento(regla, severidad, titulo, texto.format(pico=num(pico), dur=duracion(fin - ini)),
                              ini, fin, "inversor", variable=clave, valor=pico, umbral=limite))
    return eventos, estado(regla, True)


def r_consumo_base(met, a, ahora):
    hoy = local(ahora).date()
    noches = defaultdict(list)
    for m in met:
        d = local(m["t"])
        if d.hour < 5 and m.get("demand_power_w") is not None:
            noches[d.date()].append(m["demand_power_w"])
    minimos = {d: min(v) for d, v in noches.items() if len(v) >= 240 and (d < hoy or local(ahora).hour >= 5)}
    dias_a = local(a).date()
    marcadas, evaluadas = [], 0
    for d in sorted(minimos):
        if d < dias_a:
            continue
        base = [v for x, v in minimos.items() if d - timedelta(days=BASE_DIAS) <= x < d]
        if len(base) < 7:
            continue
        evaluadas += 1
        med = statistics.median(base)
        if minimos[d] >= max(med * 1.3, med + 100):
            marcadas.append((d, minimos[d], med))
    if not evaluadas:
        return [], estado("consumo_base", False, "Hace falta historial de al menos 7 noches completas antes de cada noche evaluada.")
    eventos, racha = [], []
    for item in [*marcadas, None]:
        if item and racha and (item[0] - racha[-1][0]).days == 1:
            racha.append(item)
            continue
        if len(racha) >= 3:
            ini = int(datetime.combine(racha[0][0], datetime.min.time(), ZONE).timestamp())
            fin = int(datetime.combine(racha[-1][0], datetime.min.time(), ZONE).timestamp()) + 5 * 3600
            eventos.append(evento("consumo_base", "info", "El consumo de base de la noche subió",
                                  f"Durante {len(racha)} noches seguidas el consumo mínimo entre 00:00 y 05:00 fue de hasta {num(max(r[1] for r in racha), 0)} W; lo habitual en las 14 noches anteriores era {num(racha[0][2], 0)} W. Algo que antes se apagaba quedó encendido.",
                                  ini, fin, "vatimetro", variable="demand_power_w", valor=max(r[1] for r in racha)))
        racha = [item] if item else []
    return eventos, estado("consumo_base", True)


# ---------- punto de entrada ----------

def detectar(path=DB, start=None, end=None, min_severity="info", now=None, sitio=..., radiacion=None):
    ahora = int(now if now is not None else time.time())
    b = min(int(end if end is not None else ahora), ahora + 1)
    a = int(start if start is not None else b - 7 * 86400)
    if a >= b or b - a > MAX_VENTANA or min_severity not in SEVERIDADES:
        raise ValueError("Periodo inválido (máximo 30 días) o severidad inválida")
    respuesta = {"available": True, "start": local(a).isoformat(), "end_exclusive": local(b).isoformat(),
                 "timezone": "America/Bogota", "min_severity": min_severity, "events": [], "count": 0, "reglas": []}
    path = Path(path)
    if not path.exists():
        return {**respuesta, "available": False, "reason": "Todavía no hay lecturas guardadas"}
    if sitio is ...:
        try:
            sitio = irradiancia.ubicacion()
        except irradiancia.IrradianciaError:
            sitio = None
    radiacion = radiacion or irradiancia.diaria
    base = a - BASE_DIAS * 86400
    con = reader(path)
    try:
        inv_todo = cargar(con, "saj_samples", INVERSOR, base, b)
        met_todo = cargar(con, "saj_meter_samples", VATIMETRO, base, b)
        int_inv = intentos(con, "saj_attempts", a, b)
        int_met = intentos(con, "saj_meter_attempts", a, b)
    finally:
        con.close()
    inv = [m for m in inv_todo if m["t"] >= a]
    met = [m for m in met_todo if m["t"] >= a]
    resultados = [r_sin_datos(inv, met, int_inv, int_met, a, b, ahora)]
    fallas, est = r_falla_inversor(inv, met)
    resultados += [(fallas, est), r_contador(inv, fallas), r_tension(met), r_frecuencia(met), r_strings(inv_todo, a),
                   r_produccion(inv_todo, a, b, ahora, sitio, radiacion),
                   r_umbral("corriente_residual", inv, "residual_current_ma", GFCI_MA, "alert", "Corriente residual alta",
                            "El inversor reportó {pico} mA de corriente residual (límite de disparo: un salto de 30 mA)."),
                   r_umbral("neutro_tierra", inv, "neutral_earth_v", NE_V, "info", "Tensión alta entre neutro y tierra",
                            "El inversor midió {pico} V entre neutro y tierra durante {dur}. Lo habitual es de pocos voltios."),
                   r_umbral("temperatura", inv, "heatsink_temperature_c", DISIPADOR_C, "info", "Disipador del inversor caliente",
                            "El disipador llegó a {pico} °C durante {dur}. SAJ no publica un límite para el disipador; el inversor reduce su potencia cuando el ambiente pasa de unos 45 °C.", minimo=5),
                   r_consumo_base(met_todo, a, ahora)]
    nivel = SEVERIDADES.index(min_severity)
    eventos = sorted((e for evs, _ in resultados for e in evs if SEVERIDADES.index(e["severidad"]) >= nivel), key=lambda e: e["inicio"], reverse=True)
    respuesta["reglas"] = [est for _, est in resultados]
    respuesta.update(count=len(eventos), events=eventos[:MAX_EVENTOS], truncated=len(eventos) > MAX_EVENTOS,
                     counts={s: sum(e["severidad"] == s for e in eventos) for s in SEVERIDADES},
                     unevaluated=[r["nombre"] for r in respuesta["reglas"] if r["estado"] != "evaluada"])
    return respuesta


def main():
    parser = argparse.ArgumentParser(description="Detector de anomalías de UN-SUA · solo lectura")
    parser.add_argument("action", choices=("read",))
    parser.add_argument("--start", type=int)
    parser.add_argument("--end", type=int)
    parser.add_argument("--min-severity", default="info", choices=SEVERIDADES)
    args = parser.parse_args()
    try:
        print(json.dumps(detectar(start=args.start, end=args.end, min_severity=args.min_severity), ensure_ascii=False, allow_nan=False))
    except ValueError as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
