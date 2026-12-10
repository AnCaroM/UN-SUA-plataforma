"""Herramientas que escriben: lecturas, medidor y facturas.

Todas pasan por `escribir`: permiso por correo, límite por hora, una a la vez, y
registro con el valor anterior. La validación es la de los módulos (la misma del
panel); sus mensajes llegan tal cual a Claude.
"""
import json
import threading
import time

from .. import facturas, medidor
from . import registro
from .consultas import Error, iso, instante

CANDADO = threading.Lock()
CAMPOS_FACTURA_MEDIDOR = ("desde", "hasta", "lectura_anterior", "lectura_actual", "consumo_kwh", "exportacion_kwh", "tarifa_kwh",
                          "cargos", "valor_excedentes", "total", "nota")


def escribir(config, correo, herramienta, argumentos, accion):
    """Ejecuta `accion() -> (resultado, antes, despues)` con permiso, límite y registro."""
    if not correo or correo not in config.escritura:
        raise Error("Tu acceso al conector es solo de consulta. Pide permiso de escritura a quien administra UN-SUA.")
    ahora = int(time.time())
    if registro.recientes(config.registro_db, correo, ahora - 3600) >= config.max_escrituras_hora:
        raise Error(f"Límite de {config.max_escrituras_hora} cambios por hora alcanzado. Inténtalo más tarde.")
    with CANDADO:
        try:
            resultado, antes, despues = accion()
        except (ValueError, medidor.Invalid, facturas.Invalid) as e:
            registro.guardar(config.registro_db, correo, herramienta, argumentos, False, {"error": str(e)}, cuando=ahora)
            raise Error(str(e))
        n = registro.guardar(config.registro_db, correo, herramienta, argumentos, True, resultado, antes, despues, cuando=ahora)
    return {**resultado, "registro": n}


# ── Medidor ────────────────────────────────────────────────────────────────

def _overview(config):
    return medidor.overview(config.medidor_db, config.saj_db)


def _apply(config, payload):
    return medidor.apply(payload, config.medidor_db, config.saj_db)


def _lectura_por_id(r, id):
    for x in r["lecturas"]:
        if x["id"] == id:
            return {k: x[k] for k in ("id", "medidor_id", "timestamp", "importacion_kwh", "exportacion_kwh", "nota")}
    raise Error(f"No existe la lectura {id}")


def _con_fecha(x):
    return x and {**x, "cuando": iso(x["timestamp"])}


def registrar_lectura(config, correo, fecha_hora, importacion_kwh, exportacion_kwh=None, nota=""):
    args = {"fecha_hora": fecha_hora, "importacion_kwh": importacion_kwh, "exportacion_kwh": exportacion_kwh, "nota": nota}
    t = instante(fecha_hora, "La fecha y hora de la lectura")

    def accion():
        r = _apply(config, {"accion": "lectura", "timestamp": t, "importacion_kwh": importacion_kwh,
                            "exportacion_kwh": exportacion_kwh, "nota": nota})
        nueva = next(x for x in r["lecturas"] if x["timestamp"] == t and x["medidor_id"] == r["medidor"]["id"])
        return ({"lectura": _con_fecha(nueva), "lectura_estimada_kwh": (r["registro"] or {}).get("importacion")}, None,
                _lectura_por_id(r, nueva["id"]))
    return escribir(config, correo, "registrar_lectura_medidor", args, accion)


def corregir_lectura(config, correo, id, fecha_hora=None, importacion_kwh=None, exportacion_kwh=None, nota=None):
    args = {"id": id, "fecha_hora": fecha_hora, "importacion_kwh": importacion_kwh, "exportacion_kwh": exportacion_kwh, "nota": nota}

    def accion():
        antes = _lectura_por_id(_overview(config), id)
        payload = {"accion": "lectura", "id": id,
                   "timestamp": instante(fecha_hora, "La fecha y hora de la lectura") if fecha_hora else antes["timestamp"],
                   "importacion_kwh": antes["importacion_kwh"] if importacion_kwh is None else importacion_kwh,
                   "exportacion_kwh": antes["exportacion_kwh"] if exportacion_kwh is None else exportacion_kwh,
                   "nota": antes["nota"] if nota is None else nota}
        despues = _lectura_por_id(_apply(config, payload), id)
        return {"antes": _con_fecha(antes), "ahora": _con_fecha(despues)}, antes, despues
    return escribir(config, correo, "corregir_lectura_medidor", args, accion)


def borrar_lectura(config, correo, id):
    def accion():
        antes = _lectura_por_id(_overview(config), id)
        _apply(config, {"accion": "borrar_lectura", "id": id})
        return {"borrada": _con_fecha(antes)}, antes, None
    return escribir(config, correo, "borrar_lectura_medidor", {"id": id}, accion)


def _medidor_activo(config):
    if not config.medidor_db.exists():
        return None
    con = medidor.connect(config.medidor_db)
    try:
        return medidor.active_meter(con)
    finally:
        con.close()


def configurar_medidor(config, correo, tipo, exportacion=None, marca=None, modelo=None, serie=None, anio=None, constante=None,
                       notas=None, nuevo=False):
    args = {"tipo": tipo, "exportacion": exportacion, "marca": marca, "modelo": modelo, "serie": serie, "anio": anio,
            "constante": constante, "notas": notas, "nuevo": nuevo}

    def accion():
        actual = _medidor_activo(config)
        # Corregir datos del mismo medidor conserva lo que no se indique; un medidor nuevo empieza vacío.
        base = actual if actual and not nuevo and actual["tipo"] == tipo else {}
        payload = {"accion": "configurar", "tipo": tipo, "nuevo": nuevo}
        for k, v in (("exportacion", exportacion), ("marca", marca), ("modelo", modelo), ("serie", serie), ("anio", anio),
                     ("constante", constante), ("notas", notas)):
            payload[k] = base.get(k) if v is None else v
        for k in ("marca", "modelo", "serie", "notas"):
            payload[k] = payload[k] or ""
        if tipo == "convencional" and not payload["exportacion"]:
            payload["exportacion"] = "sin_confirmar"
        r = _apply(config, payload)
        return {"medidor": r["medidor"], "nuevo_medidor": bool(not actual or r["medidor"]["id"] != actual["id"])}, actual, r["medidor"]
    return escribir(config, correo, "configurar_medidor", args, accion)


def _factura_medidor(config, id):
    con = medidor.connect(config.medidor_db)
    try:
        row = con.execute(f"SELECT id,{','.join(CAMPOS_FACTURA_MEDIDOR)} FROM facturas WHERE id=?", (id,)).fetchone()
    finally:
        con.close()
    if not row:
        raise Error(f"No existe la factura de Medidor {id}")
    d = dict(zip(("id", *CAMPOS_FACTURA_MEDIDOR), row))
    d["cargos"] = json.loads(d["cargos"])
    return d


def _bill_resumen(r, id):
    return next((f for f in r["facturas"] if f["id"] == id), None)


def registrar_factura_medidor(config, correo, datos, permitir_duplicado=False):
    def accion():
        if config.medidor_db.exists() and not permitir_duplicado:
            con = medidor.connect(config.medidor_db)
            try:
                igual = con.execute("SELECT id FROM facturas WHERE desde=? AND hasta=?", (datos.get("desde"), datos.get("hasta"))).fetchone()
            finally:
                con.close()
            if igual:
                raise ValueError(f"Ya hay una factura de Medidor con ese periodo (id {igual[0]}). Edítala, o usa permitir_duplicado si de verdad son dos.")
        antes_ids = {f["id"] for f in _overview(config)["facturas"]} if config.medidor_db.exists() else set()
        r = _apply(config, {"accion": "factura", **datos})
        nueva = next(f for f in r["facturas"] if f["id"] not in antes_ids)
        return {"factura": nueva}, None, _factura_medidor(config, nueva["id"])
    return escribir(config, correo, "registrar_factura_medidor", {"datos": datos, "permitir_duplicado": permitir_duplicado}, accion)


def editar_factura_medidor(config, correo, id, cambios):
    def accion():
        antes = _factura_medidor(config, id)
        r = _apply(config, {"accion": "factura", **{k: antes[k] for k in CAMPOS_FACTURA_MEDIDOR}, **cambios, "id": id})
        return {"factura": _bill_resumen(r, id), "campos_cambiados": sorted(cambios)}, antes, _factura_medidor(config, id)
    return escribir(config, correo, "editar_factura_medidor", {"id": id, "cambios": cambios}, accion)


def borrar_factura_medidor(config, correo, id):
    def accion():
        antes = _factura_medidor(config, id)
        _apply(config, {"accion": "borrar_factura", "id": id})
        return {"borrada": antes}, antes, None
    return escribir(config, correo, "borrar_factura_medidor", {"id": id}, accion)


# ── Facturas EBSA ──────────────────────────────────────────────────────────

def _ebsa(config, id):
    if config.facturas_db.exists():
        for f in facturas.overview(config.facturas_db)["facturas"]:
            if f["id"] == id:
                return f
    raise Error(f"No existe la factura EBSA {id}")


def _duplicados(config, limpio, id=None):
    if not config.facturas_db.exists():
        return []
    con = facturas.connect(config.facturas_db)
    try:
        return facturas.duplicates(con, limpio, id)
    finally:
        con.close()


def _num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def sugerencia_medidor(datos):
    """Factura resumida de Medidor derivada de la ficha EBSA. No se guarda: es una propuesta."""
    act, liq = datos.get("activa") or {}, datos.get("liquidacion") or {}
    consumo, tarifa = facturas.consumption(datos), _num(liq.get("valorUnitario"))
    energia = consumo * tarifa if consumo is not None and tarifa is not None else None
    cargos = []
    for origen in ("detalle", "externos", "cartera"):
        for linea in datos.get(origen) or []:
            valor, concepto = _num(linea.get("valor")), str(linea.get("concepto") or "").strip()
            if valor is None or not concepto:
                continue
            # La línea del valor de la energía ya va en consumo × tarifa.
            if origen == "detalle" and energia and abs(valor - energia) <= max(1000, 0.01 * energia):
                continue
            n = concepto.lower()
            tipo = "variable" if origen == "detalle" and any(p in n for p in ("contribuc", "subsid", "penaliz")) else "otro"
            cargos.append({"concepto": concepto[:80], "tipo": tipo, "valor": valor})
    return {"desde": datos.get("desde"), "hasta": datos.get("hasta"), "lectura_anterior": _num(act.get("anterior")),
            "lectura_actual": _num(act.get("actual")), "consumo_kwh": consumo, "tarifa_kwh": tarifa, "cargos": cargos[:30],
            "total": _num(datos.get("totalPagar")), "nota": "Desde la factura EBSA del mes " + str(datos.get("mes") or "")}


def _resumen_ebsa(limpio):
    return {"mes": limpio.get("mes"), "desde": limpio.get("desde"), "hasta": limpio.get("hasta"),
            "consumo_kwh": facturas.consumption(limpio), "total_pagar": limpio.get("totalPagar")}


def registrar_factura_ebsa(config, correo, datos, permitir_duplicado=False):
    def accion():
        limpio = facturas.normalize(datos)
        dup = _duplicados(config, limpio)
        if dup and not permitir_duplicado:
            raise ValueError("Parece repetida: " + "; ".join(f"factura {d['id']} ({', '.join(d['motivos'])})" for d in dup)
                             + ". Si de verdad es otra, usa permitir_duplicado.")
        r = facturas.apply({"accion": "guardar", "datos": datos}, config.facturas_db)
        return ({"id": r["id"], "factura": _resumen_ebsa(limpio), "sugerencia_medidor": sugerencia_medidor(limpio),
                 "siguiente": "Propón al usuario registrar también la factura resumida en Medidor (registrar_factura_medidor con "
                              "sugerencia_medidor): es la que usan la estimación y el ahorro."}, None, {"id": r["id"], "datos": limpio})
    return escribir(config, correo, "registrar_factura_ebsa", {"datos": datos, "permitir_duplicado": permitir_duplicado}, accion)


def _mezclar(antes, cambios):
    d = dict(antes)
    for k, v in cambios.items():
        d[k] = {**(d.get(k) or {}), **v} if isinstance(v, dict) and isinstance(d.get(k), dict) else v
    return d


def editar_factura_ebsa(config, correo, id, cambios, permitir_duplicado=False):
    def accion():
        antes = _ebsa(config, id)["datos"]
        nuevos = _mezclar(antes, cambios)
        limpio = facturas.normalize(nuevos)
        dup = _duplicados(config, limpio, id)
        if dup and not permitir_duplicado:
            raise ValueError("Con estos cambios quedaría repetida: " + "; ".join(f"factura {d['id']} ({', '.join(d['motivos'])})" for d in dup))
        facturas.apply({"accion": "guardar", "id": id, "datos": nuevos}, config.facturas_db)
        return {"id": id, "factura": _resumen_ebsa(limpio), "campos_cambiados": sorted(cambios)}, antes, limpio
    return escribir(config, correo, "editar_factura_ebsa", {"id": id, "cambios": cambios, "permitir_duplicado": permitir_duplicado}, accion)


def borrar_factura_ebsa(config, correo, id):
    def accion():
        f = _ebsa(config, id)
        if f["archivos"]:
            raise ValueError(f"La factura {id} tiene {len(f['archivos'])} archivo(s) adjunto(s). Borrarla también los elimina: hazlo desde el panel, en Facturas EBSA.")
        facturas.apply({"accion": "borrar", "id": id}, config.facturas_db)
        return {"borrada": {"id": id, **_resumen_ebsa(f["datos"])}}, {"id": id, "datos": f["datos"]}, None
    return escribir(config, correo, "borrar_factura_ebsa", {"id": id}, accion)
