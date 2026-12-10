"""Registro de lo que se hizo por el conector: quién, cuándo, qué y el valor anterior.

Medidor no guarda historial propio, así que este registro es lo que permite
recuperar una lectura o una factura borrada o corregida desde Claude.
"""
import json
import os
import sqlite3
import time


def connect(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("""CREATE TABLE IF NOT EXISTS acciones (
        id INTEGER PRIMARY KEY, cuando INTEGER NOT NULL, correo TEXT NOT NULL, herramienta TEXT NOT NULL,
        argumentos TEXT NOT NULL, ok INTEGER NOT NULL, resultado TEXT, antes TEXT, despues TEXT)""")
    con.execute("CREATE INDEX IF NOT EXISTS acciones_correo ON acciones(correo, cuando)")
    con.commit()
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return con


def _json(valor):
    return None if valor is None else json.dumps(valor, ensure_ascii=False, default=str)


def guardar(path, correo, herramienta, argumentos, ok, resultado=None, antes=None, despues=None, cuando=None):
    con = connect(path)
    try:
        with con:
            cur = con.execute("INSERT INTO acciones (cuando,correo,herramienta,argumentos,ok,resultado,antes,despues) VALUES (?,?,?,?,?,?,?,?)",
                              (int(time.time() if cuando is None else cuando), correo, herramienta, _json(argumentos), int(bool(ok)),
                               _json(resultado), _json(antes), _json(despues)))
            return cur.lastrowid
    finally:
        con.close()


def recientes(path, correo, desde):
    """Escrituras de un correo desde un instante (para el límite por hora)."""
    if not path.exists():
        return 0
    con = connect(path)
    try:
        return con.execute("SELECT COUNT(*) FROM acciones WHERE correo=? AND cuando>=?", (correo, desde)).fetchone()[0]
    finally:
        con.close()


def ultimas(path, limite=20, herramienta=None):
    if not path.exists():
        return []
    con = connect(path)
    try:
        sql = "SELECT id,cuando,correo,herramienta,argumentos,ok,resultado,antes,despues FROM acciones"
        args = []
        if herramienta:
            sql += " WHERE herramienta=?"
            args.append(herramienta)
        rows = con.execute(sql + " ORDER BY id DESC LIMIT ?", (*args, limite)).fetchall()
    finally:
        con.close()
    claves = ("id", "cuando", "correo", "herramienta", "argumentos", "ok", "resultado", "antes", "despues")
    salida = []
    for r in rows:
        d = dict(zip(claves, r))
        for k in ("argumentos", "resultado", "antes", "despues"):
            d[k] = None if d[k] is None else json.loads(d[k])
        d["ok"] = bool(d["ok"])
        salida.append(d)
    return salida
