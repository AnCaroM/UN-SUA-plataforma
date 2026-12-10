"""Medidor de la frontera con EBSA: tipo de medidor, lecturas físicas, facturas
y energía calculada por UN-SUA con las muestras del vatímetro SEC-C.

Cada dato conserva su origen:
- «medidor físico»: lo que una persona leyó en el medidor y registró aquí;
- «factura»: lo que EBSA cobró, registrado a mano;
- «equipos»: potencia comunicada por el SEC-C (vatímetro) y el inversor;
- «UN-SUA»: energía calculada sumando una muestra por minuto (P × 60 s).

Los minutos sin muestra no se completan: cada acumulado lleva su cobertura.
Nunca se escribe en saj.sqlite3; los registros y la caché de horas viven en
medidor.sqlite3.
"""
import argparse
from datetime import date, datetime, timedelta
import hashlib
import inspect
import json
import math
import os
from pathlib import Path
import sqlite3
import sys
import time

from . import demand
from .saj import DB as SAJ_DB, ZONE, enrich as enrich_inverter, reader, today_energy
from .storage import stored_sample

ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("UNSUA_MEDIDOR_DB", str(ROOT / "data/medidor.sqlite3")))
MINUTE = 60
HOUR = 3600
# Una hora se guarda en caché cuando ya no puede recibir muestras nuevas.
SETTLE = 2 * MINUTE
# Horas calculadas por consulta: acota el trabajo tras una actualización del decodificador.
FILL_BUDGET = 24 * 14
# Por debajo de este intercambio la animación se detiene. Es un umbral de
# visualización de UN-SUA (el SEC-C admite ±10 W de diferencia entre fases),
# no la corriente de arranque del medidor.
NEAR_ZERO_W = 20
ACTIVE_AFTER = 3 * MINUTE
TYPES = ("convencional", "bidireccional")
EXPORT_BEHAVIOUR = ("sin_confirmar", "retrocede", "se_detiene")
CHARGE_KINDS = ("fijo", "variable", "otro")
ENERGY_KEYS = ("import", "export", "generation", "self", "demand")
MAX_TEXT = 200


def cache_version():
    """Cambia si cambia cómo se decodifica una muestra del vatímetro."""
    source = inspect.getsource(demand.decode_power) + inspect.getsource(demand.enrich) + "medidor-v1"
    return hashlib.sha256(source.encode()).hexdigest()[:16]


def connect(path=DB):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS medidores (
      id INTEGER PRIMARY KEY, creado INTEGER NOT NULL, tipo TEXT NOT NULL,
      marca TEXT NOT NULL DEFAULT '', modelo TEXT NOT NULL DEFAULT '', serie TEXT NOT NULL DEFAULT '',
      anio INTEGER, constante REAL, exportacion TEXT, notas TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS lecturas (
      id INTEGER PRIMARY KEY, medidor_id INTEGER NOT NULL REFERENCES medidores(id),
      timestamp INTEGER NOT NULL, importacion_kwh REAL NOT NULL, exportacion_kwh REAL,
      nota TEXT NOT NULL DEFAULT '', registrada INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS facturas (
      id INTEGER PRIMARY KEY, desde TEXT NOT NULL, hasta TEXT NOT NULL,
      lectura_anterior REAL, lectura_actual REAL, consumo_kwh REAL NOT NULL,
      exportacion_kwh REAL, tarifa_kwh REAL NOT NULL, cargos TEXT NOT NULL,
      valor_excedentes REAL, total REAL NOT NULL, nota TEXT NOT NULL DEFAULT '',
      registrada INTEGER NOT NULL, actualizada INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS energia_horas (
      hora INTEGER PRIMARY KEY, version TEXT NOT NULL, minutos INTEGER NOT NULL,
      import_wh REAL NOT NULL, export_wh REAL NOT NULL, generation_wh REAL NOT NULL,
      self_wh REAL NOT NULL, demand_wh REAL NOT NULL);
    """)
    con.commit()
    return con


# ── Energía calculada por UN-SUA ────────────────────────────────────────────

def _empty():
    return {"minutes": 0, **{f"{k}_wh": 0.0 for k in ENERGY_KEYS}}


def _add(total, part):
    total["minutes"] += part["minutes"]
    for k in ENERGY_KEYS:
        total[f"{k}_wh"] += part[f"{k}_wh"]


def _raw(saj, a, b):
    """Energía de [a, b) sumando cada muestra válida como un minuto completo."""
    total = _empty()
    if saj is None or not demand.available(saj):
        return total
    for _, payload in saj.execute("SELECT timestamp,payload FROM saj_meter_samples WHERE timestamp>=? AND timestamp<?", (a, b)):
        sample = stored_sample(payload, demand.enrich)
        if sample is None:
            continue
        v = sample["values"]
        total["minutes"] += 1
        total["import_wh"] += v["import_power_w"] / MINUTE
        total["export_wh"] += v["export_power_w"] / MINUTE
        total["generation_wh"] += v["generation_power_w"] / MINUTE
        # Lo que el hogar usa de la generación: generación − exportación (= demanda si exporta).
        total["self_wh"] += max(0, v["generation_power_w"] - v["export_power_w"]) / MINUTE
        total["demand_wh"] += v["demand_power_w"] / MINUTE
    return total


class Energy:
    """Suma horas en caché y calcula los bordes; acota el cálculo por consulta."""

    def __init__(self, con, saj, now):
        self.con, self.saj, self.now = con, saj, now
        self.version = cache_version()
        self.budget = FILL_BUDGET
        self.pending = 0
        self.first = None
        if saj is not None and demand.available(saj):
            row = saj.execute("SELECT MIN(timestamp) FROM saj_meter_samples").fetchone()
            self.first = row[0]

    def _hour(self, h):
        row = self.con.execute("SELECT minutos,import_wh,export_wh,generation_wh,self_wh,demand_wh FROM energia_horas WHERE hora=? AND version=?", (h, self.version)).fetchone()
        if row:
            return dict(zip(("minutes", *[f"{k}_wh" for k in ENERGY_KEYS]), row))
        if self.budget <= 0:
            self.pending += 1
            return None
        self.budget -= 1
        part = _raw(self.saj, h, h + HOUR)
        with self.con:
            self.con.execute("INSERT OR REPLACE INTO energia_horas VALUES (?,?,?,?,?,?,?,?)",
                             (h, self.version, part["minutes"], *[part[f"{k}_wh"] for k in ENERGY_KEYS]))
        return part

    def between(self, a, b):
        """Energía y cobertura de [a, b), con a y b llevados al minuto."""
        a, b = a // MINUTE * MINUTE, b // MINUTE * MINUTE
        expected = max(0, (b - a) // MINUTE)
        total = _empty()
        complete = True
        if b > a:
            # Antes de la primera muestra del vatímetro no hay nada que sumar.
            lo = a if self.first is None else max(a, self.first // MINUTE * MINUTE)
            settled = (self.now - SETTLE) // HOUR * HOUR
            h0 = -(-lo // HOUR) * HOUR
            h1 = min(b // HOUR * HOUR, settled)
            if self.first is None or lo >= b:
                pass
            elif h1 <= h0:
                _add(total, _raw(self.saj, lo, b))
            else:
                _add(total, _raw(self.saj, lo, h0))
                for h in range(h0, h1, HOUR):
                    part = self._hour(h)
                    if part is None:
                        complete = False
                    else:
                        _add(total, part)
                _add(total, _raw(self.saj, h1, b))
        result = {"start": a, "end": b, "expectedMinutes": expected, "coveredMinutes": total["minutes"],
                  "coverage": round(total["minutes"] / expected, 4) if expected else None, "complete": complete}
        # Sin muestras (o con horas aún por calcular) no hay acumulado: nunca un cero inventado.
        known = complete and total["minutes"] > 0
        for k in ENERGY_KEYS:
            result[f"{k}Kwh"] = round(total[f"{k}_wh"] / 1000, 4) if known else None
        return result


# ── Validación de lo que se registra ───────────────────────────────────────

class Invalid(ValueError):
    pass


def _text(value, name, limit=MAX_TEXT):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > limit:
        raise Invalid(f"{name}: texto de hasta {limit} caracteres")
    return value.strip()


def _number(value, name, low=None, high=None, optional=False):
    if value is None or value == "":
        if optional:
            return None
        raise Invalid(f"Falta {name}")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise Invalid(f"{name} debe ser un número")
    if (low is not None and value < low) or (high is not None and value > high):
        raise Invalid(f"{name} está fuera del rango permitido")
    return float(value)


def _day(value, name):
    if not isinstance(value, str):
        raise Invalid(f"Falta {name}")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise Invalid(f"{name} no es una fecha válida") from exc


def _id(value, name="id"):
    if type(value) is not int or value < 1:
        raise Invalid(f"{name} inválido")
    return value


def configure(con, payload, now):
    tipo = payload.get("tipo")
    if tipo not in TYPES:
        raise Invalid("Elige medidor convencional o bidireccional")
    exportacion = payload.get("exportacion") if tipo == "convencional" else None
    if tipo == "convencional" and exportacion not in EXPORT_BEHAVIOUR:
        raise Invalid("Indica cómo responde el medidor a la exportación, o déjalo sin confirmar")
    anio = payload.get("anio")
    if anio is not None and (type(anio) is not int or not 1900 <= anio <= datetime.now(ZONE).year):
        raise Invalid("Año de fabricación inválido")
    row = {"tipo": tipo, "marca": _text(payload.get("marca"), "Marca", 60), "modelo": _text(payload.get("modelo"), "Modelo", 60),
           "serie": _text(payload.get("serie"), "Serie", 60), "anio": anio,
           "constante": _number(payload.get("constante"), "Constante", 0.001, 1_000_000, optional=True),
           "exportacion": exportacion, "notas": _text(payload.get("notas"), "Notas", 500)}
    current = active_meter(con)
    # Corregir los datos del mismo medidor lo actualiza; otro tipo de medidor es
    # un medidor nuevo, así sus lecturas no se mezclan con las del anterior.
    with con:
        if payload.get("nuevo") is not True and current and current["tipo"] == tipo:
            con.execute("UPDATE medidores SET marca=:marca,modelo=:modelo,serie=:serie,anio=:anio,constante=:constante,exportacion=:exportacion,notas=:notas WHERE id=:id", {**row, "id": current["id"]})
        else:
            con.execute("INSERT INTO medidores (creado,tipo,marca,modelo,serie,anio,constante,exportacion,notas) VALUES (:creado,:tipo,:marca,:modelo,:serie,:anio,:constante,:exportacion,:notas)", {**row, "creado": now})


def save_reading(con, payload, now):
    """Guarda una lectura física del medidor activo o, con `id`, corrige una ya registrada."""
    item_id = None if payload.get("id") is None else _id(payload.get("id"))
    if item_id is None:
        meter = active_meter(con)
        if not meter:
            raise Invalid("Primero indica el tipo de medidor")
    else:
        # Al corregir, la lectura sigue siendo del medidor en que se registró.
        row = con.execute("SELECT m.id,m.tipo,m.exportacion FROM lecturas l JOIN medidores m ON m.id=l.medidor_id WHERE l.id=?", (item_id,)).fetchone()
        if not row:
            raise Invalid("La lectura ya no existe")
        meter = dict(zip(("id", "tipo", "exportacion"), row))
    stamp = payload.get("timestamp")
    if type(stamp) is not int or not 946684800 <= stamp <= now + 60:
        raise Invalid("La fecha y hora de la lectura no puede ser futura")
    imported = _number(payload.get("importacion_kwh"), "La lectura", 0, 99_999_999)
    exported = _number(payload.get("exportacion_kwh"), "La lectura de exportación", 0, 99_999_999, optional=meter["tipo"] == "convencional")
    if meter["tipo"] == "convencional":
        exported = None
    other = -1 if item_id is None else item_id
    if con.execute("SELECT 1 FROM lecturas WHERE medidor_id=? AND timestamp=? AND id!=?", (meter["id"], stamp, other)).fetchone():
        raise Invalid("Ya hay una lectura de este medidor a esa hora")
    # Un registro que solo puede avanzar no baja: es casi siempre un error al copiar.
    forward_only = meter["tipo"] == "bidireccional" or meter["exportacion"] == "se_detiene"
    if forward_only:
        before = con.execute("SELECT importacion_kwh,exportacion_kwh FROM lecturas WHERE medidor_id=? AND timestamp<? AND id!=? ORDER BY timestamp DESC LIMIT 1", (meter["id"], stamp, other)).fetchone()
        after = con.execute("SELECT importacion_kwh,exportacion_kwh FROM lecturas WHERE medidor_id=? AND timestamp>? AND id!=? ORDER BY timestamp LIMIT 1", (meter["id"], stamp, other)).fetchone()
        if (before and (imported < before[0] or (exported is not None and before[1] is not None and exported < before[1]))) or \
           (after and (imported > after[0] or (exported is not None and after[1] is not None and exported > after[1]))):
            raise Invalid("Este registro solo avanza: la lectura no encaja con las anteriores y posteriores")
    note = _text(payload.get("nota"), "Nota")
    with con:
        if item_id is None:
            con.execute("INSERT INTO lecturas (medidor_id,timestamp,importacion_kwh,exportacion_kwh,nota,registrada) VALUES (?,?,?,?,?,?)",
                        (meter["id"], stamp, imported, exported, note, now))
        else:
            con.execute("UPDATE lecturas SET timestamp=?,importacion_kwh=?,exportacion_kwh=?,nota=? WHERE id=?", (stamp, imported, exported, note, item_id))


def save_bill(con, payload, now):
    start, end = _day(payload.get("desde"), "El inicio del periodo"), _day(payload.get("hasta"), "El fin del periodo")
    if end < start or (end - start).days > 120 or end > datetime.fromtimestamp(now, ZONE).date() + timedelta(days=62):
        raise Invalid("El periodo facturado debe ir de una fecha a otra posterior, con un máximo de 120 días")
    charges = payload.get("cargos", [])
    if not isinstance(charges, list) or len(charges) > 30:
        raise Invalid("Máximo 30 cargos por factura")
    clean = []
    for c in charges:
        if not isinstance(c, dict) or c.get("tipo") not in CHARGE_KINDS:
            raise Invalid("Cada cargo necesita concepto, tipo y valor")
        concept = _text(c.get("concepto"), "Concepto", 80)
        if not concept:
            raise Invalid("Cada cargo necesita un concepto")
        clean.append({"concepto": concept, "tipo": c["tipo"], "valor": _number(c.get("valor"), f"El valor de «{concept}»", -100_000_000, 100_000_000)})
    row = {
        "desde": start.isoformat(), "hasta": end.isoformat(),
        "lectura_anterior": _number(payload.get("lectura_anterior"), "La lectura anterior", 0, 99_999_999, optional=True),
        "lectura_actual": _number(payload.get("lectura_actual"), "La lectura actual", 0, 99_999_999, optional=True),
        "consumo_kwh": _number(payload.get("consumo_kwh"), "el consumo facturado", 0, 10_000_000),
        "exportacion_kwh": _number(payload.get("exportacion_kwh"), "La energía exportada", 0, 10_000_000, optional=True),
        "tarifa_kwh": _number(payload.get("tarifa_kwh"), "la tarifa por kWh", 0, 100_000),
        "cargos": json.dumps(clean, ensure_ascii=False),
        "valor_excedentes": _number(payload.get("valor_excedentes"), "El valor de los excedentes", 0, 1_000_000_000, optional=True),
        "total": _number(payload.get("total"), "el valor total", -1_000_000_000, 1_000_000_000),
        "nota": _text(payload.get("nota"), "Nota", 500), "now": now,
    }
    bill_id = payload.get("id")
    with con:
        if bill_id is None:
            con.execute("""INSERT INTO facturas (desde,hasta,lectura_anterior,lectura_actual,consumo_kwh,exportacion_kwh,tarifa_kwh,cargos,valor_excedentes,total,nota,registrada,actualizada)
                           VALUES (:desde,:hasta,:lectura_anterior,:lectura_actual,:consumo_kwh,:exportacion_kwh,:tarifa_kwh,:cargos,:valor_excedentes,:total,:nota,:now,:now)""", row)
        elif con.execute("""UPDATE facturas SET desde=:desde,hasta=:hasta,lectura_anterior=:lectura_anterior,lectura_actual=:lectura_actual,consumo_kwh=:consumo_kwh,
                            exportacion_kwh=:exportacion_kwh,tarifa_kwh=:tarifa_kwh,cargos=:cargos,valor_excedentes=:valor_excedentes,total=:total,nota=:nota,actualizada=:now
                            WHERE id=:id""", {**row, "id": _id(bill_id)}).rowcount != 1:
            raise Invalid("La factura ya no existe")


def delete(con, table, item_id):
    with con:
        if con.execute(f"DELETE FROM {table} WHERE id=?", (_id(item_id),)).rowcount != 1:
            raise Invalid("El registro ya no existe")


def apply(payload, path=DB, saj_path=SAJ_DB, now=None):
    if not isinstance(payload, dict):
        raise Invalid("Solicitud inválida")
    now = int(time.time() if now is None else now)
    action = payload.get("accion")
    con = connect(path)
    try:
        if action == "configurar":
            configure(con, payload, now)
        elif action == "lectura":
            save_reading(con, payload, now)
        elif action == "borrar_lectura":
            delete(con, "lecturas", payload.get("id"))
        elif action == "factura":
            save_bill(con, payload, now)
        elif action == "borrar_factura":
            delete(con, "facturas", payload.get("id"))
        else:
            raise Invalid("Acción desconocida")
    finally:
        con.close()
    return overview(path, saj_path, now)


# ── Lo que ve el panel ─────────────────────────────────────────────────────

def active_meter(con):
    row = con.execute("SELECT id,creado,tipo,marca,modelo,serie,anio,constante,exportacion,notas FROM medidores ORDER BY id DESC LIMIT 1").fetchone()
    return dict(zip(("id", "creado", "tipo", "marca", "modelo", "serie", "anio", "constante", "exportacion", "notas"), row)) if row else None


def live(saj, now):
    """Última muestra del vatímetro y del inversor: lo que comunican los equipos."""
    result = {"state": "no_attempts", "sample": None, "lastAttempt": None, "inverter": None, "nearZeroW": NEAR_ZERO_W}
    if saj is None:
        return result
    if demand.available(saj):
        last = saj.execute("SELECT timestamp,ok,error FROM saj_meter_attempts ORDER BY timestamp DESC LIMIT 1").fetchone()
        latest = saj.execute("SELECT payload FROM saj_meter_samples ORDER BY timestamp DESC LIMIT 1").fetchone()
        sample = stored_sample(latest[0], demand.enrich) if latest else None
        if sample:
            v = sample["values"]
            result["sample"] = {"timestamp": sample["timestamp"], "receivedAt": sample.get("receivedAt"),
                                **{k: v[k] for k in ("import_power_w", "export_power_w", "generation_power_w", "demand_power_w", "grid_power_w")}}
        if last:
            result["lastAttempt"] = {"timestamp": last[0], "ok": bool(last[1]), "error": last[2]}
            result["state"] = "stopped" if now - last[0] > ACTIVE_AFTER else "active" if last[1] else "error"
    if saj.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='saj_samples'").fetchone():
        row = saj.execute("SELECT payload FROM saj_samples ORDER BY timestamp DESC LIMIT 1").fetchone()
        sample = stored_sample(row[0], enrich_inverter) if row else None
        if sample:
            result["inverter"] = {"timestamp": sample["timestamp"], "ac_power_w": sample["values"].get("ac_power_w"),
                                  "status": sample["values"].get("status"), "todayEnergy": today_energy(sample, now)}
    return result


def _bounds(day_from, day_to):
    a = int(datetime.combine(date.fromisoformat(day_from), datetime.min.time(), ZONE).timestamp())
    b = int(datetime.combine(date.fromisoformat(day_to) + timedelta(days=1), datetime.min.time(), ZONE).timestamp())
    return a, b


def _bill(row, energy, now):
    keys = ("id", "desde", "hasta", "lectura_anterior", "lectura_actual", "consumo_kwh", "exportacion_kwh", "tarifa_kwh", "cargos", "valor_excedentes", "total", "nota", "registrada", "actualizada")
    bill = dict(zip(keys, row))
    bill["cargos"] = json.loads(bill["cargos"])
    by_kind = {k: round(sum(c["valor"] for c in bill["cargos"] if c["tipo"] == k), 2) for k in CHARGE_KINDS}
    energy_value = round(bill["consumo_kwh"] * bill["tarifa_kwh"], 2)
    components = energy_value + sum(by_kind.values()) - (bill["valor_excedentes"] or 0)
    a, b = _bounds(bill["desde"], bill["hasta"])
    measured = energy.between(a, min(b, now))
    self_kwh = measured["selfKwh"]
    bill["calculo"] = {
        "energia": energy_value, "cargos": by_kind, "componentes": round(components, 2),
        "sinExplicar": round(bill["total"] - components, 2),
        # El consumo facturado según las lecturas que trae la propia factura.
        "consumoSegunLecturas": None if bill["lectura_anterior"] is None or bill["lectura_actual"] is None else round(bill["lectura_actual"] - bill["lectura_anterior"], 4),
    }
    bill["unsua"] = measured
    bill["ahorro"] = {"kwh": self_kwh, "tarifa": bill["tarifa_kwh"],
                      "valor": None if self_kwh is None else round(self_kwh * bill["tarifa_kwh"], 2),
                      "cobertura": measured["coverage"]}
    return bill


def _register(meter, reading, energy):
    """Lectura estimada a partir de la última lectura física y lo que midió el SEC-C desde entonces."""
    since = energy.between(reading["timestamp"], energy.now)
    imported, exported = since["importKwh"], since["exportKwh"]
    base = {"desde": reading, "medido": since}
    if not since["complete"]:
        return {**base, "importacion": None, "exportacion": None, "alternativa": None}
    imported, exported = imported or 0.0, exported or 0.0
    if meter["tipo"] == "bidireccional":
        return {**base, "importacion": round(reading["importacion_kwh"] + imported, 4),
                "exportacion": None if reading["exportacion_kwh"] is None else round(reading["exportacion_kwh"] + exported, 4), "alternativa": None}
    forward = round(reading["importacion_kwh"] + imported, 4)
    backward = round(reading["importacion_kwh"] + imported - exported, 4)
    if meter["exportacion"] == "retrocede":
        return {**base, "importacion": backward, "exportacion": None, "alternativa": None}
    if meter["exportacion"] == "se_detiene":
        return {**base, "importacion": forward, "exportacion": None, "alternativa": None}
    # Sin confirmar: se muestra el registro sin restar la exportación y, aparte, lo que marcaría si retrocede.
    return {**base, "importacion": forward, "exportacion": None, "alternativa": backward if exported > 0 else None}


def overview(path=DB, saj_path=SAJ_DB, now=None):
    now = int(time.time() if now is None else now)
    con = connect(path)
    saj = reader(saj_path) if Path(saj_path).exists() else None
    try:
        energy = Energy(con, saj, now)
        meter = active_meter(con)
        meters = [dict(zip(("id", "creado", "tipo", "marca", "modelo"), r)) for r in con.execute("SELECT id,creado,tipo,marca,modelo FROM medidores ORDER BY id")]
        readings = [dict(zip(("id", "medidor_id", "timestamp", "importacion_kwh", "exportacion_kwh", "nota", "registrada"), r))
                    for r in con.execute("SELECT id,medidor_id,timestamp,importacion_kwh,exportacion_kwh,nota,registrada FROM lecturas ORDER BY timestamp")]
        # Entre dos lecturas físicas del mismo medidor: cuánto avanzó y cuánto midió el SEC-C.
        previous = {}
        for r in readings:
            p = previous.get(r["medidor_id"])
            r["comparacion"] = None
            if p:
                m = energy.between(p["timestamp"], r["timestamp"])
                r["comparacion"] = {"desde": p["timestamp"], "avanceImportacion": round(r["importacion_kwh"] - p["importacion_kwh"], 4),
                                    "avanceExportacion": None if r["exportacion_kwh"] is None or p["exportacion_kwh"] is None else round(r["exportacion_kwh"] - p["exportacion_kwh"], 4),
                                    "medido": m}
            previous[r["medidor_id"]] = r
        register = None
        if meter:
            own = [r for r in readings if r["medidor_id"] == meter["id"]]
            if own:
                register = _register(meter, own[-1], energy)
        bills = [_bill(r, energy, now) for r in con.execute("SELECT id,desde,hasta,lectura_anterior,lectura_actual,consumo_kwh,exportacion_kwh,tarifa_kwh,cargos,valor_excedentes,total,nota,registrada,actualizada FROM facturas ORDER BY desde")]
        current = None
        if bills:
            # Desde el fin de la última factura: se valora con su tarifa, y así se indica.
            last = bills[-1]
            a = _bounds(last["hasta"], last["hasta"])[1]
            if a < now:
                m = energy.between(a, now)
                current = {"desde": a, "medido": m, "tarifa": last["tarifa_kwh"], "tarifaDe": last["id"],
                           "valor": None if m["selfKwh"] is None else round(m["selfKwh"] * last["tarifa_kwh"], 2)}
        return {"now": now, "medidor": meter, "medidores": meters, "lecturas": readings, "registro": register,
                "facturas": bills, "periodoActual": current, "vivo": live(saj, now),
                "primeraMuestra": energy.first, "calculando": energy.pending}
    finally:
        con.close()
        if saj is not None:
            saj.close()


def main():
    parser = argparse.ArgumentParser(description="Medidor de la frontera con EBSA")
    parser.add_argument("action", choices=("overview", "apply"))
    args = parser.parse_args()
    # Las rutas se leen al ejecutar, no al importar: así se pueden redirigir (pruebas).
    try:
        if args.action == "overview":
            result = overview(DB, SAJ_DB)
        else:
            raw = sys.stdin.read(65537)
            if len(raw) > 65536:
                raise Invalid("Solicitud demasiado grande")
            result = apply(json.loads(raw), DB, SAJ_DB)
    except (Invalid, json.JSONDecodeError) as exc:
        result = {"error": str(exc), "invalid": True}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
