"""Facturas de EBSA registradas a mano, con la misma forma que la factura impresa.

Independiente del medidor: su propia base (`data/facturas.sqlite3`) y su carpeta
de originales (`data/facturas-archivos/`). Nada se interpreta con IA ni sale de la
instalación. Guarda lo que la persona copió del papel; las comprobaciones de
coherencia se hacen en la vista y no cambian los datos.

Cada edición conserva la versión anterior en `cambios`.
"""
import argparse
from datetime import date, datetime
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("UNSUA_FACTURAS_DB", str(ROOT / "data/facturas.sqlite3")))
ARCHIVOS = Path(os.environ.get("UNSUA_FACTURAS_ARCHIVOS", str(ROOT / "data/facturas-archivos")))
MAX_TEXT = 200
MAX_NOTE = 2000
MAX_LINES = 40
MAX_FILES = 10
MAX_FILE_BYTES = 8 * 1024 * 1024
FILE_TYPES = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic"}
NUMBER_LIMIT = 1e12

# La forma de una factura de EBSA. "t" texto, "n" número, "d" fecha, "m" mes,
# "h" fecha y hora, "l" lista de líneas (concepto y valor).
GROUPS = {
    "cliente": {"nombre": "t", "direccion": "t", "municipio": "t"},
    "activa": {"anterior": "n", "actual": "n", "factor": "n", "consumoMes": "n", "prefacturado": "n", "totalConsumo": "n"},
    "reactiva": {"anterior": "n", "actual": "n", "factor": "n", "consumoMes": "n", "prefacturado": "n", "totalConsumo": "n"},
    "tecnicos": {"nivelTension": "t", "circuito": "t", "grupo": "t", "estrato": "t", "claseServicio": "t", "propiedadActivos": "t",
                 "iua": "t", "carga": "t", "ruta": "t", "medidorActiva": "t", "medidorReactiva": "t"},
    "liquidacion": {"valorUnitario": "n", "kwhSubsidiados": "n", "porcentaje": "n", "valorVenta": "n", "subsidioContribucion": "n"},
    "cu": {"g": "n", "t": "n", "d": "n", "cv": "n", "pr": "n", "r": "n", "cf": "n", "cu": "n", "costoDiario": "n"},
    "calidad": {"mes": "n", "diu": "n", "dium": "n", "diug": "n", "fiu": "n", "fium": "n", "fiug": "n"},
    "foes": {"consumo": "n", "valorUnitario": "n", "total": "n"},
    "comercial": {"financiacion": "n", "cuotas": "n", "ultimoPago": "n", "fechaUltimoPago": "d"},
    "meta": {"metaKwh": "n", "kwhPenalizados": "n"},
}
FIELDS = {
    "cuenta": "t", "documento": "t", "mes": "m", "desde": "d", "hasta": "d", "tipoLiquidacion": "t", "tipoLectura": "t",
    "generacion": "h", "detalle": "l", "cartera": "l", "externos": "l", "totalPeriodo": "n", "baseIva": "n", "iva": "n",
    "pagoOportuno": "d", "suspension": "d", "totalPagar": "n", "nota": "t",
}


class Invalid(ValueError):
    pass


def connect(path=DB):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS facturas (
      id INTEGER PRIMARY KEY,
      cuenta TEXT NOT NULL, documento TEXT NOT NULL, mes TEXT NOT NULL,
      desde TEXT NOT NULL, hasta TEXT NOT NULL,
      consumo_kwh REAL NOT NULL, total REAL NOT NULL,
      datos TEXT NOT NULL, creada INTEGER NOT NULL, actualizada INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS facturas_periodo ON facturas(hasta);
    CREATE TABLE IF NOT EXISTS cambios (
      id INTEGER PRIMARY KEY,
      factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
      cuando INTEGER NOT NULL, antes TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archivos (
      id INTEGER PRIMARY KEY,
      factura_id INTEGER NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
      nombre TEXT NOT NULL, tipo TEXT NOT NULL, bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL, subido INTEGER NOT NULL
    );
    """)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return con


# --- Validación ------------------------------------------------------------

def _text(value, name, limit=MAX_TEXT):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > limit:
        raise Invalid(f"{name}: texto de hasta {limit} caracteres")
    return value.strip()


def _number(value, name):
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or abs(value) > NUMBER_LIMIT:
        raise Invalid(f"{name} debe ser un número")
    return value


def _day(value, name):
    if value in (None, ""):
        return None
    if not isinstance(value, str) or len(value) != 10:
        _fail(name)
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        _fail(name)


def _month(value, name):
    if value in (None, ""):
        return None
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
        _fail(name)
    return value


def _moment(value, name):
    if value in (None, ""):
        return None
    if not isinstance(value, str) or len(value) != 16:
        _fail(name)
    try:
        return datetime.fromisoformat(value).strftime("%Y-%m-%dT%H:%M")
    except ValueError:
        _fail(name)


def _fail(name):
    raise Invalid(f"{name} no es una fecha válida")


def _lines(value, name):
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > MAX_LINES:
        raise Invalid(f"{name}: hasta {MAX_LINES} líneas")
    out = []
    for line in value:
        if not isinstance(line, dict):
            raise Invalid(f"{name}: cada línea necesita concepto y valor")
        concept, amount = _text(line.get("concepto"), f"{name}: concepto"), _number(line.get("valor"), f"{name}: valor")
        if concept or amount is not None:
            out.append({"concepto": concept, "valor": amount})
    return out


CHECK = {"t": _text, "n": _number, "d": _day, "m": _month, "h": _moment, "l": _lines}


def normalize(data):
    """Deja solo los campos conocidos, con su tipo. Exige lo mínimo para ubicar la factura."""
    if not isinstance(data, dict):
        raise Invalid("Factura inválida")
    out = {}
    for key, kind in FIELDS.items():
        out[key] = _text(data.get(key), "Nota", MAX_NOTE) if key == "nota" else CHECK[kind](data.get(key), key)
    for group, fields in GROUPS.items():
        raw = data.get(group) or {}
        if not isinstance(raw, dict):
            raise Invalid(f"{group}: datos inválidos")
        out[group] = {key: CHECK[kind](raw.get(key), f"{group}.{key}") for key, kind in fields.items()}
    hist = data.get("historico") or {}
    if not isinstance(hist, dict) or not isinstance(hist.get("meses", []), list) or len(hist.get("meses", [])) > 12:
        raise Invalid("Histórico inválido")
    out["historico"] = {
        "meses": [{"mes": _month(m.get("mes"), "Mes del histórico"), "kwh": _number(m.get("kwh"), "Histórico")} for m in hist.get("meses", []) if isinstance(m, dict)],
        "promedio": _number(hist.get("promedio"), "Promedio del histórico"),
    }
    if not out["mes"]:
        raise Invalid("Falta el mes de servicio")
    if not out["desde"] or not out["hasta"]:
        raise Invalid("Falta el periodo de servicio")
    if out["hasta"] <= out["desde"] or (date.fromisoformat(out["hasta"]) - date.fromisoformat(out["desde"])).days > 400:
        raise Invalid("El periodo de servicio debe ir de una fecha a otra posterior, con un máximo de 400 días")
    if consumption(out) is None:
        raise Invalid("Falta el consumo del periodo")
    if out["totalPagar"] is None:
        raise Invalid("Falta el total a pagar")
    return out


def consumption(data):
    act = data.get("activa") or {}
    return act.get("totalConsumo") if act.get("totalConsumo") is not None else act.get("consumoMes")


# --- Registro --------------------------------------------------------------

def duplicates(con, data, item_id=None):
    """Otras facturas con el mismo documento, o de la misma cuenta con el mismo periodo o mes."""
    rows = con.execute("SELECT id,mes,desde,hasta,documento,cuenta FROM facturas WHERE id IS NOT ?", (item_id,)).fetchall()
    out = []
    for fid, mes, desde, hasta, doc, cuenta in rows:
        reasons = []
        if data.get("documento") and doc == data["documento"]:
            reasons.append("mismo documento equivalente")
        same_account = cuenta == (data.get("cuenta") or "")
        if same_account and desde == data.get("desde") and hasta == data.get("hasta"):
            reasons.append("mismo periodo")
        elif same_account and mes == data.get("mes"):
            reasons.append("mismo mes de servicio")
        if reasons:
            out.append({"id": fid, "mes": mes, "desde": desde, "hasta": hasta, "motivos": reasons})
    return out


def save(con, payload, now):
    data = normalize(payload.get("datos"))
    item_id = None if payload.get("id") is None else _id(payload.get("id"))
    row = (data["cuenta"], data["documento"], data["mes"], data["desde"], data["hasta"], consumption(data), data["totalPagar"],
           json.dumps(data, ensure_ascii=False, sort_keys=True))
    with con:
        if item_id is None:
            item_id = con.execute("INSERT INTO facturas (cuenta,documento,mes,desde,hasta,consumo_kwh,total,datos,creada,actualizada) VALUES (?,?,?,?,?,?,?,?,?,?)",
                                  (*row, now, now)).lastrowid
        else:
            before = con.execute("SELECT datos FROM facturas WHERE id=?", (item_id,)).fetchone()
            if not before:
                raise Invalid("La factura ya no existe")
            if before[0] != row[-1]:
                con.execute("INSERT INTO cambios (factura_id,cuando,antes) VALUES (?,?,?)", (item_id, now, before[0]))
                con.execute("UPDATE facturas SET cuenta=?,documento=?,mes=?,desde=?,hasta=?,consumo_kwh=?,total=?,datos=?,actualizada=? WHERE id=?",
                            (*row, now, item_id))
    return item_id


def _id(value, name="id"):
    if type(value) is not int or value < 1:
        raise Invalid(f"{name} inválido")
    return value


def file_path(sha, kind):
    return ARCHIVOS / f"{sha}{FILE_TYPES[kind]}"


def add_file(con, payload, now):
    """Registra un original que la API ya escribió en `ARCHIVOS` con su sha256 como nombre."""
    item_id = _id(payload.get("factura_id"), "Factura")
    kind = payload.get("tipo")
    sha = payload.get("sha256")
    if kind not in FILE_TYPES or not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise Invalid("Archivo inválido")
    path = file_path(sha, kind)
    try:
        name = _text(payload.get("nombre"), "Nombre del archivo") or f"original{FILE_TYPES[kind]}"
        if not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
            raise Invalid("El archivo no llegó completo")
        if not con.execute("SELECT 1 FROM facturas WHERE id=?", (item_id,)).fetchone():
            raise Invalid("La factura ya no existe")
        if con.execute("SELECT COUNT(*) FROM archivos WHERE factura_id=?", (item_id,)).fetchone()[0] >= MAX_FILES:
            raise Invalid(f"Máximo {MAX_FILES} archivos por factura")
    except Invalid:
        # No queda un archivo huérfano si nadie más lo usa.
        _unlink_unused(con, [(sha, kind)])
        raise
    with con:
        con.execute("INSERT INTO archivos (factura_id,nombre,tipo,bytes,sha256,subido) VALUES (?,?,?,?,?,?)",
                    (item_id, name, kind, path.stat().st_size, sha, now))


def _unlink_unused(con, shas):
    for sha, kind in shas:
        if not con.execute("SELECT 1 FROM archivos WHERE sha256=? AND tipo=?", (sha, kind)).fetchone():
            file_path(sha, kind).unlink(missing_ok=True)


def delete_file(con, payload):
    file_id = _id(payload.get("id"), "Archivo")
    row = con.execute("SELECT sha256,tipo FROM archivos WHERE id=?", (file_id,)).fetchone()
    if not row:
        raise Invalid("El archivo ya no existe")
    with con:
        con.execute("DELETE FROM archivos WHERE id=?", (file_id,))
    _unlink_unused(con, [row])


def delete(con, payload):
    item_id = _id(payload.get("id"))
    files = con.execute("SELECT sha256,tipo FROM archivos WHERE factura_id=?", (item_id,)).fetchall()
    with con:
        if con.execute("DELETE FROM facturas WHERE id=?", (item_id,)).rowcount != 1:
            raise Invalid("La factura ya no existe")
    _unlink_unused(con, files)


def file_info(path, file_id):
    con = connect(path)
    try:
        row = con.execute("SELECT nombre,tipo,sha256 FROM archivos WHERE id=?", (_id(file_id, "Archivo"),)).fetchone()
    finally:
        con.close()
    if not row:
        raise Invalid("El archivo ya no existe")
    return {"nombre": row[0], "tipo": row[1], "ruta": str(file_path(row[2], row[1]))}


def overview(path=DB):
    con = connect(path)
    try:
        files = {}
        for fid, factura, name, kind, size, sub in con.execute("SELECT id,factura_id,nombre,tipo,bytes,subido FROM archivos ORDER BY id"):
            files.setdefault(factura, []).append({"id": fid, "nombre": name, "tipo": kind, "bytes": size, "subido": sub})
        changes = dict(con.execute("SELECT factura_id,COUNT(*) FROM cambios GROUP BY factura_id").fetchall())
        bills = [{"id": fid, "datos": json.loads(data), "creada": c, "actualizada": u, "archivos": files.get(fid, []), "cambios": changes.get(fid, 0)}
                 for fid, data, c, u in con.execute("SELECT id,datos,creada,actualizada FROM facturas ORDER BY hasta,desde,id")]
    finally:
        con.close()
    return {"facturas": bills, "limites": {"archivos": MAX_FILES, "bytes": MAX_FILE_BYTES, "tipos": list(FILE_TYPES)}}


def history(path, item_id):
    con = connect(path)
    try:
        rows = con.execute("SELECT cuando,antes FROM cambios WHERE factura_id=? ORDER BY id DESC", (_id(item_id),)).fetchall()
    finally:
        con.close()
    return {"cambios": [{"cuando": when, "antes": json.loads(before)} for when, before in rows]}


def apply(payload, path=DB, now=None):
    if not isinstance(payload, dict):
        raise Invalid("Solicitud inválida")
    now = int(time.time() if now is None else now)
    action = payload.get("accion")
    if action == "archivo":
        return file_info(path, payload.get("id"))
    if action == "historial":
        return history(path, payload.get("id"))
    con = connect(path)
    result = {}
    try:
        if action == "revisar":
            data = normalize(payload.get("datos"))
            item_id = None if payload.get("id") is None else _id(payload.get("id"))
            return {"duplicados": duplicates(con, data, item_id)}
        if action == "guardar":
            result["id"] = save(con, payload, now)
        elif action == "borrar":
            delete(con, payload)
        elif action == "registrar_archivo":
            add_file(con, payload, now)
        elif action == "borrar_archivo":
            delete_file(con, payload)
        else:
            raise Invalid("Acción desconocida")
    finally:
        con.close()
    return {**overview(path), **result}


def main():
    parser = argparse.ArgumentParser(description="Facturas de EBSA registradas a mano")
    parser.add_argument("action", choices=("overview", "apply"))
    args = parser.parse_args()
    # Las rutas se leen al ejecutar, no al importar: así se pueden redirigir (pruebas).
    try:
        if args.action == "overview":
            result = overview(DB)
        else:
            raw = sys.stdin.read(262145)
            if len(raw) > 262144:
                raise Invalid("Solicitud demasiado grande")
            result = apply(json.loads(raw), DB)
    except (Invalid, json.JSONDecodeError) as exc:
        result = {"error": str(exc), "invalid": True}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
