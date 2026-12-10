"""Pruebas en la Raspberry: latencia de consultas (S2), retardo de actualización (W1),
carga del histórico (W2), recursos (R1), puertos abiertos (SEC1) y rutas sin sesión (SEC2).

Se corre en la Raspberry, con el servicio en marcha. Sobre la base en uso solo lee.
La base de un año se arma aparte (en el disco, no en /tmp, que vive en la RAM)
copiando hacia atrás los días reales, y se borra al terminar. Las peticiones sin
sesión usan cuerpos vacíos o inválidos: aunque la autenticación fallara, no
escribirían nada.

    .venv/bin/python -m evaluacion.pi [--salida archivo.json] [--w1-minutos 6] [--repeticiones 10] [--sin-anio] [--solo-w1]
"""
import argparse
import json
import os
import re
import socket
import sqlite3
import statistics
import subprocess
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(os.environ.get("UNSUA_ROOT", Path.home() / "UN-SUA"))
PY = str(ROOT / ".venv/bin/python")
DB = ROOT / "data/saj.sqlite3"
ANIO = Path.home() / "unsua-eval-anio"
PANEL = "http://127.0.0.1:3100"
MCP = "http://127.0.0.1:3200/mcp"
SERVICIOS = ("unsua-saj", "unsua-web", "unsua-mcp", "unsua-avisos", "cloudflared")


# ---------- recursos (R1), en segundo plano durante toda la prueba ----------

def rss(servicio):
    """Memoria residente (MB) del proceso principal de un servicio y sus hijos. Esta Raspberry no expone memory.current por servicio."""
    pid = subprocess.run(["systemctl", "show", "-p", "MainPID", "--value", servicio], capture_output=True, text=True).stdout.strip()
    if not pid or pid == "0":
        return 0
    hijos = subprocess.run(["pgrep", "-P", pid], capture_output=True, text=True).stdout.split()
    total = 0
    for p in [pid, *hijos]:
        try:
            total += next(int(l.split()[1]) for l in open(f"/proc/{p}/status") if l.startswith("VmRSS"))
        except (OSError, StopIteration):
            pass
    return total / 1024


class Recursos(threading.Thread):
    def __init__(self, cada=2.0):
        super().__init__(daemon=True)
        self.cada, self.fase, self.muestras, self.alto = cada, "reposo", [], threading.Event()

    @staticmethod
    def cpu():
        v = [int(x) for x in open("/proc/stat").readline().split()[1:]]
        return sum(v), v[3] + v[4]

    def run(self):
        total0, ocio0 = self.cpu()
        while not self.alto.wait(self.cada):
            total, ocio = self.cpu()
            mem = dict(l.split(":") for l in open("/proc/meminfo"))
            kb = lambda k: int(mem[k].split()[0])
            servicios = {s: rss(s) for s in SERVICIOS}
            self.muestras.append({"t": time.time(), "fase": self.fase,
                                  "cpu_pct": round(100 * (1 - (ocio - ocio0) / max(1, total - total0)), 1),
                                  "ram_usada_mb": round((kb("MemTotal") - kb("MemAvailable")) / 1024),
                                  "temp_c": int(open("/sys/class/thermal/thermal_zone0/temp").read()) / 1000,
                                  "servicios_mb": {k: round(v) for k, v in servicios.items()}})
            total0, ocio0 = total, ocio

    def resumen(self):
        out = {}
        for fase in dict.fromkeys(m["fase"] for m in self.muestras):
            ms = [m for m in self.muestras if m["fase"] == fase]
            st = lambda k: {"mediana": statistics.median(m[k] for m in ms), "max": max(m[k] for m in ms)}
            out[fase] = {"muestras": len(ms), "cpu_pct": st("cpu_pct"), "ram_usada_mb": st("ram_usada_mb"), "temp_c": st("temp_c"),
                         "servicios_mb_max": {s: max(m["servicios_mb"].get(s, 0) for m in ms) for s in SERVICIOS}}
        return out


# ---------- latencias (S2, W2) ----------

def medir(cmd, n, env=None):
    tiempos, tam = [], 0
    for _ in range(n):
        t0 = time.monotonic()
        r = subprocess.run(cmd, cwd=ROOT, env={**os.environ, **(env or {})}, capture_output=True, timeout=120)
        tiempos.append(time.monotonic() - t0)
        if r.returncode:
            return {"error": r.stderr.decode()[-300:]}
        tam = len(r.stdout)
    tiempos.sort()
    return {"n": n, "mediana_ms": round(statistics.median(tiempos) * 1000), "p95_ms": round(tiempos[max(0, round(0.95 * n) - 1)] * 1000),
            "max_ms": round(tiempos[-1] * 1000), "respuesta_kb": round(tam / 1024, 1)}


def consultas(db, ahora, n):
    """Las mismas llamadas que hace el panel (proceso de Python por petición) y las del agente."""
    env = {"UNSUA_SAJ_DB": str(db)}
    rango = lambda dias: ["--start", str(ahora - dias * 86400), "--end", str(ahora)]
    script = str(ROOT / "web/scripts/saj.py")
    agente = ("import sys,json;from datetime import datetime;from unsua.agent_tools import MonitoringTools as M;from unsua.saj import ZONE;"
              "t=M(path=sys.argv[1],now=datetime.fromtimestamp(int(sys.argv[2]),ZONE));"
              "print(json.dumps(t.get_history('ac_power_w',datetime.fromtimestamp(int(sys.argv[2])-29*86400-82800,ZONE).isoformat(),'','5min'))[:200])")
    return {
        "panel_1_dia": medir([PY, script, "read", "--hours", "24", "--variable", "ac_power_w", *rango(1)], n, env),
        "panel_7_dias": medir([PY, script, "read", "--hours", "168", "--variable", "ac_power_w", *rango(7)], n, env),
        "panel_7_dias_csv": medir([PY, script, "export", "--hours", "168", "--variable", "ac_power_w", *rango(7)], max(3, n // 3), env),
        "agente_30_dias": medir([PY, "-c", agente, str(db), str(ahora)], n),
        "alertas_7_dias": medir([PY, "-m", "unsua.anomalias", "read", "--start", str(ahora - 7 * 86400), "--end", str(ahora)], max(3, n // 3), env),
        "alertas_30_dias": medir([PY, "-m", "unsua.anomalias", "read", "--start", str(ahora - 30 * 86400 + 60), "--end", str(ahora)], max(3, n // 3), env),
    }


def un_anio(destino):
    """Base de 365 días: los días reales repetidos hacia atrás, con sus registros crudos (mismo tamaño por fila)."""
    destino.mkdir(exist_ok=True)
    path = destino / "saj.sqlite3"
    src = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    dst = sqlite3.connect(path)
    src.backup(dst)
    src.close()
    t0, t1 = dst.execute("SELECT MIN(timestamp), MAX(timestamp) FROM saj_attempts").fetchone()
    tramo = (t1 - t0) // 86400 * 86400
    k = 1
    while t1 - k * tramo > t1 - 365 * 86400:
        for tabla in ("saj_samples", "saj_meter_samples", "saj_attempts", "saj_meter_attempts"):
            cols = [c[1] for c in dst.execute(f"PRAGMA table_info({tabla})")][1:]
            dst.execute(f"INSERT OR IGNORE INTO {tabla} (timestamp,{','.join(cols)}) SELECT timestamp-?,{','.join(cols)} FROM {tabla} "
                        f"WHERE timestamp>=? AND timestamp<? AND timestamp-?>=?", (k * tramo, t1 - tramo, t1, k * tramo, t1 - 365 * 86400))
        dst.commit()
        k += 1
    filas = {t: dst.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("saj_samples", "saj_meter_samples")}
    dst.close()
    return path, {"filas": filas, "mb": round(path.stat().st_size / 2**20)}


def anio_sql(db):
    """Un año completo de una vez (no hay pantalla que lo pida): energía diaria de 365 días."""
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        t0 = time.monotonic()
        dias = con.execute("SELECT date(timestamp,'unixepoch','-5 hours') d, MAX(json_extract(payload,'$.values.daily_energy_kwh')) "
                           "FROM saj_samples GROUP BY d").fetchall()
        return {"dias": len(dias), "ms": round((time.monotonic() - t0) * 1000)}
    finally:
        con.close()


# ---------- retardo de actualización (W1) ----------

def refresco_s():
    """Intervalo con que el panel desplegado vuelve a pedir datos (web/app/components/refresco.ts); 60 s en versiones anteriores."""
    f = ROOT / "web/app/components/refresco.ts"
    m = re.search(r"REFRESCO_MS\s*=\s*([\d_]+)", f.read_text()) if f.exists() else None
    return int(m.group(1).replace("_", "")) / 1000 if m else 60.0


def retardo(minutos, clientes=6):
    """De la muestra a la pantalla. Se mide cuándo queda en la base y, aparte, cuándo la recibe un navegador que pide datos
    al ritmo del panel. Cada navegador tiene su propia fase respecto del recolector (depende de cuándo se abrió la página),
    así que se simulan `clientes` navegadores repartidos en el intervalo; cada consulta es la misma que hace el panel."""
    refresco = refresco_s()
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    ultima = lambda: con.execute("SELECT MAX(timestamp) FROM saj_meter_samples").fetchone()[0]
    script, env = str(ROOT / "web/scripts/saj.py"), {**os.environ, "UNSUA_SAJ_DB": str(DB)}
    en_base = ultima()
    inicio = time.time()
    fin = inicio + minutos * 60
    proximo = [inicio + i * refresco / clientes for i in range(clientes)]
    visto = [en_base] * clientes
    base, pantalla = [], []
    while time.time() < fin:
        t = ultima()
        if t and t != en_base:
            base.append(round(time.time() - t, 2))
            en_base = t
        i = min(range(clientes), key=proximo.__getitem__)
        if time.time() >= proximo[i]:
            disponible, ahora = ultima(), int(time.time())
            subprocess.run([PY, script, "read", "--hours", "24", "--variable", "ac_power_w", "--start", str(ahora - 86400), "--end", str(ahora)],
                           cwd=ROOT, env=env, capture_output=True, timeout=60)
            if disponible and disponible != visto[i]:
                pantalla.append(round(time.time() - disponible, 2))
                visto[i] = disponible
            proximo[i] += refresco
        time.sleep(0.25)
    con.close()
    resumen = lambda xs: {"n": len(xs), "mediana": statistics.median(xs), "p95": sorted(xs)[max(0, round(0.95 * len(xs)) - 1)],
                          "min": min(xs), "max": max(xs)} if xs else None
    return {"minutos": minutos, "intervalo_muestreo_s": 60, "refresco_navegador_s": refresco, "navegadores_simulados": clientes,
            "base_s": resumen(base), "pantalla_s": resumen(pantalla)}


# ---------- seguridad (SEC1, SEC2) ----------

def puertos():
    ip = subprocess.run(["hostname", "-I"], capture_output=True, text=True).stdout.split()[0]

    def abierto(p):
        with socket.socket() as s:
            s.settimeout(0.3)
            # Contra la propia IP, un puerto efímero puede conectarse consigo mismo (apertura simultánea): eso no es un servicio.
            return p if s.connect_ex((ip, p)) == 0 and s.getsockname()[1] != p else None
    with ThreadPoolExecutor(256) as ex:
        abiertos = sorted(p for p in ex.map(abierto, range(1, 65536)) if p)
    escucha = subprocess.run(["ss", "-tulnH"], capture_output=True, text=True).stdout.splitlines()
    return {"ip_lan": ip, "tcp_abiertos_desde_la_ip_lan": abiertos,
            "escuchando": sorted({" ".join(l.split()[i] for i in (0, 4)) for l in escucha})}


RUTAS = [("GET", "/"), ("GET", "/inversor"), ("GET", "/medidor"), ("GET", "/facturas"), ("GET", "/asistente"), ("GET", "/personalizacion"),
         ("GET", "/inicio"), ("GET", "/api/saj?hours=24"), ("GET", "/api/saj/anomalias"), ("GET", "/api/medidor"), ("GET", "/api/facturas"),
         ("GET", "/api/facturas/archivo?id=1"), ("GET", "/api/chat"), ("GET", "/api/session"), ("GET", "/api/branding"),
         ("GET", "/api/branding/logo/claro"), ("POST", "/api/chat"), ("POST", "/api/medidor"), ("POST", "/api/facturas"),
         ("POST", "/api/facturas/archivo"), ("PUT", "/api/branding")]
PUBLICAS = {"/inicio", "/api/session", "/api/branding/logo/claro"}   # públicas por diseño (portada, estado de sesión, logo de la portada)


def pedir(metodo, url, headers=None, cuerpo=None):
    req = urllib.request.Request(url, method=metodo, data=cuerpo, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, r.read(300).decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read(300).decode(errors="replace")
    except OSError as e:
        return None, str(e)


def sin_sesion():
    filas = []
    for host in ("panel.un-sua.online", None):
        for metodo, ruta in RUTAS:
            h = {"Host": host} if host else {}
            cuerpo = b"{}" if metodo != "GET" else None
            if cuerpo:
                h["Content-Type"] = "application/json"
            codigo, texto = pedir(metodo, PANEL + ruta, h, cuerpo)
            filas.append({"host": host or "127.0.0.1:3100", "metodo": metodo, "ruta": ruta, "codigo": codigo,
                          "publica_por_diseno": ruta.split("?")[0] in PUBLICAS, "respuesta": texto[:120]})
    init = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                       "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "evaluacion", "version": "1"}}}).encode()
    codigo, texto = pedir("POST", MCP, {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "Host": "mcp.un-sua.online"}, init)
    filas.append({"host": "mcp.un-sua.online", "metodo": "POST", "ruta": "/mcp (initialize)", "codigo": codigo, "publica_por_diseno": False, "respuesta": texto[:120]})
    abiertas = [f for f in filas if not f["publica_por_diseno"] and f["codigo"] not in (401, 403)]
    return {"peticiones": len(filas), "respondieron_sin_sesion": abiertas, "detalle": filas}


def main():
    p = argparse.ArgumentParser(description="Pruebas de la plataforma en la Raspberry")
    p.add_argument("--salida", default="/tmp/unsua-eval-data/resultados/pi.json")
    p.add_argument("--w1-minutos", type=float, default=6)
    p.add_argument("--repeticiones", type=int, default=10)
    p.add_argument("--sin-anio", action="store_true", help="no armar la base de un año")
    p.add_argument("--solo-w1", action="store_true", help="medir solo el retardo de actualización")
    args = p.parse_args()
    if args.solo_w1:
        res = {"inicio": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "W1": retardo(args.w1_minutos)}
        Path(args.salida).parent.mkdir(parents=True, exist_ok=True)
        Path(args.salida).write_text(json.dumps(res, ensure_ascii=False, indent=1))
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return
    res = {"inicio": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    rec = Recursos()
    rec.start()
    print("W1: retardo de actualización…", flush=True)
    res["W1"] = retardo(args.w1_minutos)
    print("S2/W2: consultas sobre la base actual…", flush=True)
    rec.fase = "consultas"
    ahora = int(time.time())
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    res["base_actual"] = {"mb": round(DB.stat().st_size / 2**20), "filas": {t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("saj_samples", "saj_meter_samples")}}
    con.close()
    res["S2_actual"] = consultas(DB, ahora, args.repeticiones)
    if not args.sin_anio:
        print("S2: armando la base de un año…", flush=True)
        rec.fase = "armando_anio"
        try:
            path, info = un_anio(ANIO)
            res["base_anio"] = info
            print("S2: consultas sobre la base de un año…", flush=True)
            rec.fase = "consultas"
            res["S2_anio"] = consultas(path, ahora, args.repeticiones)
            res["S2_anio"]["un_anio_sql"] = anio_sql(path)
        finally:
            for f in ANIO.glob("*"):
                f.unlink()
            ANIO.rmdir()
    rec.fase = "reposo"
    print("SEC1/SEC2…", flush=True)
    res["SEC1"] = puertos()
    res["SEC2"] = sin_sesion()
    time.sleep(30)
    rec.alto.set()
    rec.join()
    res["R1"] = rec.resumen()
    Path(args.salida).parent.mkdir(parents=True, exist_ok=True)
    Path(args.salida).write_text(json.dumps(res, ensure_ascii=False, indent=1))
    print(json.dumps({k: v for k, v in res.items() if k not in ("SEC2",)}, ensure_ascii=False, indent=1))
    print("SEC2 respondieron sin sesión:", json.dumps(res["SEC2"]["respondieron_sin_sesion"], ensure_ascii=False))


if __name__ == "__main__":
    main()
