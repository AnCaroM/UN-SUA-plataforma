"""Herramientas de consulta: solo leen. Reutilizan los módulos que usa el panel."""
from datetime import date, datetime, timedelta
import time

from .. import anomalias, demand, estimacion, facturas, medidor
from ..agent_tools import ALIASES, MonitoringTools
from ..saj import CATALOG, INTERVAL, ZONE, reader
from . import registro

MAX_DIAS = 30
MAX_EVENTOS = 100
PERSONALES = {"cuenta", "documento"}
PERSONALES_GRUPO = {"cliente": ("nombre", "direccion", "municipio")}
OCULTO = "(oculto)"


class Error(ValueError):
    """Error de uso que se devuelve tal cual a Claude."""


# ── Tiempo ─────────────────────────────────────────────────────────────────

def instante(texto, nombre="La fecha"):
    """Epoch de una fecha u hora ISO; sin zona se entiende hora de Bogotá; una fecha sola es su medianoche."""
    texto = str(texto).strip()
    try:
        if len(texto) == 10:
            d = datetime.combine(date.fromisoformat(texto), datetime.min.time(), ZONE)
        else:
            d = datetime.fromisoformat(texto.replace("Z", "+00:00"))
            d = d if d.tzinfo else d.replace(tzinfo=ZONE)
    except ValueError:
        raise Error(f"{nombre} debe ser una fecha (AAAA-MM-DD) o fecha y hora ISO (AAAA-MM-DDTHH:MM) en hora de Bogotá")
    return int(d.timestamp())


def iso(t):
    return None if t is None else datetime.fromtimestamp(t, ZONE).isoformat(timespec="minutes")


def rango(desde, hasta, ahora, defecto_horas=24, max_dias=MAX_DIAS):
    """(desde, hasta) en epoch. Un «hasta» futuro (por ejemplo, el final de hoy) se recorta a ahora."""
    b = instante(hasta, "«hasta»") if hasta else ahora
    a = instante(desde, "«desde»") if desde else b - defecto_horas * 3600
    if a >= b:
        raise Error("«desde» debe ser anterior a «hasta»")
    if a >= ahora:
        raise Error("«desde» no puede ser una fecha futura: todavía no hay datos")
    b = min(b, ahora)
    if b - a > max_dias * 86400:
        raise Error(f"El periodo máximo es de {max_dias} días")
    return a, b


def _herramientas(config, ahora):
    return MonitoringTools(source="saj", days=30, path=config.saj_db, now=datetime.fromtimestamp(ahora, ZONE),
                           medidor_path=config.medidor_db)


def _monitor(config, ahora, metodo, *args):
    try:
        return getattr(_herramientas(config, ahora), metodo)(*args)
    except ValueError as e:
        raise Error(str(e))


# ── Sistema y estado ───────────────────────────────────────────────────────

def _primera(path, tabla):
    if not path.exists():
        return None
    con = reader(path)
    try:
        if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tabla,)).fetchone():
            return None
        return con.execute(f"SELECT MIN(timestamp), MAX(timestamp), COUNT(*) FROM {tabla}").fetchone()
    finally:
        con.close()


def info_sistema(config, ahora):
    inv, met = _primera(config.saj_db, "saj_samples"), _primera(config.saj_db, "saj_meter_samples")
    datos = lambda r: None if not r or not r[2] else {"desde": iso(r[0]), "hasta": iso(r[1]), "muestras": r[2]}
    return {
        "nombre": "UN-SUA, monitorización fotovoltaica de Casablanca (Tunja, Boyacá)",
        "zona_horaria": "America/Bogota",
        "intervalo_muestras_s": INTERVAL,
        "equipos": {"inversor": "SAJ R6-10K-T2-32-LV, Modbus TCP mediante el SEC-C, solo lectura",
                    "vatimetro": "SEC-C: intercambio con la red, generación y demanda; tensión, corriente y frecuencia por fase",
                    "medidor": "Medidor de EBSA: lecturas físicas registradas a mano"},
        "datos": {"inversor": datos(inv), "vatimetro": datos(met)},
        "modulos": {
            "inversor y vatímetro": "estado_actual, estado_captura, historico, energia_generada, comparar_periodos, balance_energia",
            "alertas": "alertas (detector con reglas explicables, no diagnósticos)",
            "medidor": "medidor_resumen, lecturas_medidor, facturas_medidor, estimar_factura",
            "facturas EBSA": "facturas_ebsa, factura_ebsa, historial_factura_ebsa, revisar_factura_ebsa",
            "conector": "registro_conector",
        },
        "variables_inversor": [{"clave": f["key"], "nombre": f["label"], "unidad": f["unit"], "grupo": f["group"]} for f in CATALOG],
        "variables_vatimetro": [{"clave": f["key"], "nombre": f["label"], "unidad": f["unit"]} for f in demand.CATALOG],
        "alias": ALIASES,
        "limites": [
            f"Consultas de hasta {MAX_DIAS} días; histórico con 500 puntos como máximo.",
            "Los minutos sin muestra no se completan: cada acumulado trae su cobertura.",
            "No controla equipos: las herramientas solo leen o registran datos en las bases de UN-SUA.",
            "Los códigos del inversor son códigos del equipo, no diagnósticos eléctricos.",
            "La temperatura es la del disipador o interior del inversor, no la del panel.",
        ],
        "consultado": iso(ahora),
    }


def estado_actual(config, ahora):
    r = _monitor(config, ahora, "get_current_status")
    edad = None if r["timestamp"] is None else round((ahora - r["timestamp"]) / 60, 1)
    return {"inversor": {"lectura": iso(r["timestamp"]), "hace_min": edad, "captura": r["collector"], "valores": r["values"]},
            "energia_hoy": r["today_energy"], "vatimetro": r["demand"], "unidades": r["units"], "consultado": iso(ahora)}


def _intentos(con, tabla, ahora):
    if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tabla,)).fetchone():
        return None
    ultimo = con.execute(f"SELECT timestamp, ok, error FROM {tabla} ORDER BY timestamp DESC LIMIT 1").fetchone()
    exito = con.execute(f"SELECT MAX(timestamp) FROM {tabla} WHERE ok=1").fetchone()[0]
    def tasa(seg):
        ok, total = con.execute(f"SELECT SUM(ok), COUNT(*) FROM {tabla} WHERE timestamp>=?", (ahora - seg,)).fetchone()
        return {"intentos": total, "exitosos": ok or 0, "porcentaje": round(100 * (ok or 0) / total, 1) if total else None}
    estado = "sin_intentos" if not ultimo else "detenida" if ahora - ultimo[0] > 180 else "activa" if ultimo[1] else "error"
    return {"estado": estado, "ultimo_intento": None if not ultimo else {"cuando": iso(ultimo[0]), "ok": bool(ultimo[1]), "error": ultimo[2]},
            "ultimo_exito": iso(exito), "ultimas_24h": tasa(86400), "ultimos_7_dias": tasa(7 * 86400)}


def estado_captura(config, ahora):
    if not config.saj_db.exists():
        return {"disponible": False, "motivo": "Todavía no hay base de lecturas."}
    con = reader(config.saj_db)
    try:
        return {"disponible": True, "inversor": _intentos(con, "saj_attempts", ahora),
                "vatimetro": _intentos(con, "saj_meter_attempts", ahora), "consultado": iso(ahora),
                "nota": ("La captura intenta leer cada minuto. «detenida» = más de 3 min sin intentos (recolector parado o Raspberry sin red). "
                         "El inversor se apaga de noche y no responde: por eso su éxito en 24 h y 7 días sale bajo sin que haya falla. Para saber si funciona, mira su último éxito durante el día.")}
    finally:
        con.close()


# ── Series y energía ───────────────────────────────────────────────────────

def historico(config, ahora, variable, desde="", hasta="", resolucion="5min"):
    a, b = rango(desde, hasta, ahora)
    return _monitor(config, ahora, "get_history", variable, iso(a), iso(b), resolucion)


def energia_generada(config, ahora, desde="", hasta="", agrupacion="dia"):
    agrupacion = {"dia": "day", "semana": "week", "mes": "month"}.get(agrupacion, agrupacion)
    hoy = datetime.fromtimestamp(ahora, ZONE).replace(hour=0, minute=0, second=0, microsecond=0)
    a, b = rango(desde or hoy.isoformat(), hasta, ahora)
    return _monitor(config, ahora, "get_energy", iso(a), iso(b), agrupacion)


def comparar_periodos(config, ahora, variable, desde_a, hasta_a, desde_b, hasta_b):
    (a1, b1), (a2, b2) = (rango(d, h, ahora) for d, h in ((desde_a, hasta_a), (desde_b, hasta_b)))
    return _monitor(config, ahora, "compare_periods", variable, *(iso(x) for x in (a1, b1, a2, b2)))


def _abrir_energia(config, ahora):
    con = medidor.connect(config.medidor_db)
    saj = reader(config.saj_db) if config.saj_db.exists() else None
    return con, saj, medidor.Energy(con, saj, ahora)


def balance_energia(config, ahora, desde="", hasta="", por_dia=False):
    a, b = rango(desde, hasta, ahora)
    con, saj, energia = _abrir_energia(config, ahora)
    try:
        total = energia.between(a, b)
        dias = []
        if por_dia:
            d = datetime.fromtimestamp(a, ZONE).date()
            while True:
                x = max(a, int(datetime.combine(d, datetime.min.time(), ZONE).timestamp()))
                y = min(b, int(datetime.combine(d + timedelta(days=1), datetime.min.time(), ZONE).timestamp()))
                if x >= b:
                    break
                dias.append({"dia": d.isoformat(), **_kwh(energia.between(x, y))})
                d += timedelta(days=1)
        return {"desde": iso(a), "hasta": iso(b), **_kwh(total), "por_dia": dias or None, "calculando_horas": energia.pending,
                "metodo": "Suma de una muestra por minuto del vatímetro SEC-C (potencia × 60 s). Autoconsumo = generación − exportación. "
                          "Los minutos sin muestra no se completan; si la cobertura es incompleta los kWh quedan en null.",
                "fuente": "vatímetro SEC-C"}
    finally:
        con.close()
        if saj is not None:
            saj.close()


def _kwh(m):
    return {"importado_kwh": m["importKwh"], "exportado_kwh": m["exportKwh"], "generado_kwh": m["generationKwh"],
            "autoconsumo_kwh": m["selfKwh"], "demanda_kwh": m["demandKwh"],
            "cobertura": m["coverage"], "minutos_con_muestra": m["coveredMinutes"], "minutos_esperados": m["expectedMinutes"]}


# ── Alertas ────────────────────────────────────────────────────────────────

NIVELES = {"informativo": "info", "aviso": "warning", "alerta": "alert"}
NOMBRE_NIVEL = {v: k for k, v in NIVELES.items()}


def alertas(config, ahora, desde="", hasta="", nivel_minimo="informativo"):
    if nivel_minimo not in NIVELES:
        raise Error("nivel_minimo debe ser informativo, aviso o alerta")
    a, b = rango(desde, hasta, ahora, defecto_horas=7 * 24)
    try:
        r = anomalias.detectar(config.saj_db, a, b, NIVELES[nivel_minimo], now=ahora)
    except ValueError as e:
        raise Error(str(e))
    if not r["available"]:
        return {"disponible": False, "motivo": r.get("reason")}
    eventos = [{**{k: e[k] for k in ("id", "regla", "titulo", "detalle", "inicio_iso", "fin_iso", "minutos", "en_curso", "fuente", "base",
                                       "variable", "valor_pico", "umbral", "referencia")},
                "severidad": NOMBRE_NIVEL[e["severidad"]], **({"episodios": e["episodios"]} if e.get("episodios") else {})}
               for e in r["events"][:MAX_EVENTOS]]
    return {"disponible": True, "desde": iso(a), "hasta": iso(b), "total": r["count"],
            "por_nivel": {NOMBRE_NIVEL[k] + "s": v for k, v in r["counts"].items()},
            "eventos": eventos, "eventos_truncados": r["count"] > MAX_EVENTOS,
            "reglas": [{"id": x["id"], "nombre": x["nombre"], "estado": x["estado"].replace("_", " "), "motivo": x["motivo"],
                        "base": x["base"], "criterio": x["criterio"], "referencia": x["referencia"]} for x in r["reglas"]],
            "nota": "Hallazgos de reglas explicables sobre los datos guardados; no son diagnósticos eléctricos."}


# ── Medidor ────────────────────────────────────────────────────────────────

def _medidor(config, ahora):
    if not config.medidor_db.exists():
        return None
    return medidor.overview(config.medidor_db, config.saj_db, ahora)


def _lectura(x):
    return {**x, "cuando": iso(x["timestamp"]), "registrada": iso(x["registrada"])}


def medidor_resumen(config, ahora):
    r = _medidor(config, ahora)
    if r is None or not r["medidor"]:
        return {"configurado": False, "motivo": "No hay medidor configurado en Medidor."}
    registro_ = r["registro"]
    return {"configurado": True, "medidor": {**r["medidor"], "creado": iso(r["medidor"]["creado"])},
            "lectura_estimada": None if not registro_ else {
                "importacion_kwh": registro_["importacion"], "exportacion_kwh": registro_["exportacion"],
                "si_retrocede_kwh": registro_["alternativa"], "desde_lectura": _lectura(registro_["desde"]),
                "medido_desde_entonces": registro_["medido"]},
            "periodo_sin_facturar": r["periodoActual"] and {**r["periodoActual"], "desde": iso(r["periodoActual"]["desde"])},
            "lecturas": len(r["lecturas"]), "facturas": len(r["facturas"]), "ahora": r["vivo"],
            "nota": "Lectura estimada = última lectura física + energía medida por el SEC-C desde entonces."}


def lecturas_medidor(config, ahora, limite=50):
    r = _medidor(config, ahora)
    if r is None:
        return {"lecturas": [], "total": 0}
    lecturas = [_lectura(x) for x in reversed(r["lecturas"])]
    return {"lecturas": lecturas[:max(1, min(limite, 500))], "total": len(lecturas),
            "nota": "De la más reciente a la más antigua. «comparacion» = avance del medidor frente a lo que midió el SEC-C entre lecturas."}


def facturas_medidor(config, ahora):
    r = _medidor(config, ahora)
    if r is None:
        return {"facturas": [], "total": 0}
    return {"facturas": list(reversed(r["facturas"])), "total": len(r["facturas"]),
            "nota": "Facturas resumidas de Medidor (las que usa la estimación y el ahorro). La ficha completa de EBSA está en facturas_ebsa."}


def estimar_factura(config, ahora, fecha_lectura=""):
    try:
        return estimacion.estimar(config.medidor_db, config.saj_db, now=ahora, fecha_lectura=fecha_lectura or None)
    except ValueError as e:
        raise Error(str(e))


# ── Facturas EBSA ──────────────────────────────────────────────────────────

def ocultar(config, datos):
    if config.datos_personales:
        return datos
    d = {**datos, **{k: OCULTO for k in PERSONALES if datos.get(k)}}
    for g, campos in PERSONALES_GRUPO.items():
        if isinstance(d.get(g), dict):
            d[g] = {**d[g], **{c: OCULTO for c in campos if d[g].get(c)}}
    return d


def _ebsa(config):
    if not config.facturas_db.exists():
        return []
    return facturas.overview(config.facturas_db)["facturas"]


def facturas_ebsa(config, ahora):
    lista = [{"id": f["id"], "mes": f["datos"].get("mes"), "desde": f["datos"].get("desde"), "hasta": f["datos"].get("hasta"),
              "consumo_kwh": facturas.consumption(f["datos"]), "total_pagar": f["datos"].get("totalPagar"),
              "archivos": len(f["archivos"]), "versiones_anteriores": f["cambios"], "actualizada": iso(f["actualizada"])}
             for f in reversed(_ebsa(config))]
    return {"facturas": lista, "total": len(lista), "nota": "Usa factura_ebsa con el id para ver la ficha completa."}


def factura_ebsa(config, ahora, id):
    for f in _ebsa(config):
        if f["id"] == id:
            return {"id": id, "datos": ocultar(config, f["datos"]), "creada": iso(f["creada"]), "actualizada": iso(f["actualizada"]),
                    "archivos": [{**a, "subido": iso(a["subido"])} for a in f["archivos"]], "versiones_anteriores": f["cambios"],
                    "nota": "Los archivos originales (PDF o fotos) se ven en el panel, en Facturas EBSA."}
    raise Error(f"No existe la factura EBSA {id}")


def historial_factura_ebsa(config, ahora, id):
    if not config.facturas_db.exists():
        raise Error(f"No existe la factura EBSA {id}")
    try:
        cambios = facturas.history(config.facturas_db, id)["cambios"]
    except ValueError as e:
        raise Error(str(e))
    return {"id": id, "versiones": [{"hasta": iso(c["cuando"]), "datos": ocultar(config, c["antes"])} for c in cambios],
            "nota": "Cada versión es como estaba la factura antes de cada cambio, de la más reciente a la más antigua."}


def revisar_factura_ebsa(config, ahora, datos, id=None):
    try:
        limpio = facturas.normalize(datos)
    except ValueError as e:
        raise Error(str(e))
    dup = []
    if config.facturas_db.exists():
        con = facturas.connect(config.facturas_db)
        try:
            dup = facturas.duplicates(con, limpio, id)
        finally:
            con.close()
    return {"valida": True, "datos": limpio, "duplicados": dup, "consumo_kwh": facturas.consumption(limpio)}


# ── Registro ───────────────────────────────────────────────────────────────

def registro_conector(config, ahora, limite=20, herramienta=""):
    filas = registro.ultimas(config.registro_db, max(1, min(limite, 200)), herramienta or None)
    for f in filas:
        f["cuando"] = iso(f["cuando"])
    return {"acciones": filas, "nota": "«antes» es el valor que había antes de la acción: sirve para deshacer a mano."}


def ahora():
    return int(time.time())
