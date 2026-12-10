"""Evaluación del detector de anomalías con fallas sintéticas.

Inyecta una falla a la vez sobre una copia de los datos reales, corre el detector
tal como está desplegado (`unsua.anomalias.detectar`) y compara sus hallazgos con
los de la misma copia sin inyección. Un hallazgo nuevo de la regla esperada que
toca la ventana de la falla cuenta como detección; uno de esa regla fuera de la
ventana, como falsa alarma. Los de otras reglas se listan aparte (colaterales).

Fallas (una por corrida, elegidas con una semilla fija):
- parcial: la corriente y la potencia de una cadena × 0,7 a 0,9 durante 2 a 6 horas.
- desconectada: una cadena con tensión, corriente y potencia en cero hasta las 18:00.
- comunicacion: se borran las lecturas del inversor y del vatímetro (15 min a 4 h).
- comunicacion_inversor: se borran solo las del inversor, de día.
- gradual: toda la planta pierde 0,5 % más cada día, hasta el final de los datos.

No habla con los equipos ni usa la red: la radiación sale de la caché copiada.

    .venv/bin/python -m evaluacion.deteccion [--datos data/eval] [--n 30] [--semilla 2026]
"""
import argparse
import json
import random
import shutil
import sqlite3
import statistics
import tempfile
from collections import Counter
from datetime import datetime, time, timedelta
from functools import partial
from pathlib import Path

from unsua import anomalias as an, irradiancia
from unsua.saj import INTERVAL, ZONE

ROOT = Path(__file__).resolve().parents[1]
DATOS = ROOT / "data/eval"
ESPERADAS = {"parcial": {"strings_pv"}, "desconectada": {"strings_pv"}, "comunicacion": {"sin_datos"},
             "comunicacion_inversor": {"sin_datos"}, "gradual": {"produccion_dia", "strings_pv"}}
# Tiempo que una regla necesita ver la condición antes de poder avisar; la diaria avisa al cerrar el día.
DURACION_MINIMA = {"strings_pv": 30 * INTERVAL, "sin_datos": 600}
ERROR_INVERSOR = "Comunicación SAJ: falla inyectada"
ERROR_VATIMETRO = "Sin conexión con el vatímetro a través del SEC-C"


def local(t):
    return datetime.fromtimestamp(t, ZONE)


def medianoche(dia):
    return int(datetime.combine(dia, time.min, ZONE).timestamp())


def copia_de_trabajo(origen, destino):
    """Copia sin los registros crudos (el detector solo lee `values`): pesa poco y se duplica rápido."""
    src = sqlite3.connect(f"{Path(origen).resolve().as_uri()}?immutable=1", uri=True)
    dst = sqlite3.connect(destino)
    try:
        src.backup(dst)
        dst.execute("PRAGMA journal_mode=DELETE")
        for tabla in ("saj_samples", "saj_meter_samples"):
            dst.execute(f"UPDATE {tabla} SET payload=json_remove(payload,'$.raw')")
        dst.commit()
        dst.execute("VACUUM")
    finally:
        src.close()
        dst.close()


# ---------- inyección ----------

def escalar(con, a, b, factores):
    """Multiplica variables del inversor en [a, b). `factores`: {variable: (factor, decimales)}."""
    campos = ",".join(f"'$.values.{k}', round(json_extract(payload,'$.values.{k}')*?, {dec})" for k, (_, dec) in factores.items())
    con.execute(f"UPDATE saj_samples SET payload=json_set(payload,{campos}) WHERE timestamp>=? AND timestamp<?",
                (*[f for f, _ in factores.values()], a, b))


def inyectar(con, falla):
    a, b, tipo = falla["inicio"], falla["fin"], falla["tipo"]
    if tipo == "parcial":
        n, f = falla["cadena"], falla["factor"]
        escalar(con, a, b, {f"pv{n}_current_a": (f, 2), f"pv{n}_power_w": (f, 0)})
    elif tipo == "desconectada":
        n = falla["cadena"]
        escalar(con, a, b, {f"pv{n}_voltage_v": (0, 1), f"pv{n}_current_a": (0, 2), f"pv{n}_power_w": (0, 0)})
    elif tipo in ("comunicacion", "comunicacion_inversor"):
        con.execute("DELETE FROM saj_samples WHERE timestamp>=? AND timestamp<?", (a, b))
        con.execute("UPDATE saj_attempts SET ok=0, error=? WHERE timestamp>=? AND timestamp<?", (ERROR_INVERSOR, a, b))
        if tipo == "comunicacion":
            con.execute("DELETE FROM saj_meter_samples WHERE timestamp>=? AND timestamp<?", (a, b))
            con.execute("UPDATE saj_meter_attempts SET ok=0, error=? WHERE timestamp>=? AND timestamp<?", (ERROR_VATIMETRO, a, b))
    elif tipo == "gradual":
        dia, k = local(a).date(), 1
        while medianoche(dia) < b:
            f = max(0.0, 1 - falla["tasa"] * k)
            escalar(con, max(a, medianoche(dia)), min(b, medianoche(dia + timedelta(days=1))),
                    {"pv1_current_a": (f, 2), "pv1_power_w": (f, 0), "pv2_current_a": (f, 2), "pv2_power_w": (f, 0),
                     "ac_power_w": (f, 0), "daily_energy_kwh": (f, 2)})
            dia, k = dia + timedelta(days=1), k + 1
    else:
        raise ValueError(f"Falla desconocida: {tipo}")
    con.commit()


# ---------- qué puede ver la regla de strings ----------

def minutos_evaluables(path, a, b):
    """Minutos en que la regla de strings calcula un puntaje: ambas cadenas con corriente y con historial."""
    con = an.reader(path)
    try:
        inv = an.cargar(con, "saj_samples", an.INVERSOR, a - an.BASE_DIAS * 86400, b)
    finally:
        con.close()
    an.r_strings(inv, a)   # deja el puntaje en cada muestra evaluada
    return sorted(m["t"] for m in inv if m.get("_m") is not None)


def observable(evaluables, a, b):
    """La regla exige 30 minutos seguidos (con huecos de hasta 5 min) para avisar: ¿los hay en [a, b)?"""
    racha, previo = 0, None
    for t in evaluables:
        if not a <= t < b:
            continue
        racha = racha + 1 if previo is not None and t - previo <= an.HUECO + INTERVAL else 1
        if racha >= 30:
            return True
        previo = t
    return False


# ---------- plan de fallas ----------

def presentes(con, tabla, a, b):
    return con.execute(f"SELECT COUNT(*) FROM {tabla} WHERE timestamp>=? AND timestamp<?", (a, b)).fetchone()[0]


def plan(path, a, b, evaluables, n, semilla, factor=(0.7, 0.9), tasa=0.005):
    """`n` fallas de cada tipo, al azar pero repetibles. Las de cadena caen en días en que la regla ya tiene historial."""
    azar = random.Random(semilla)
    con = sqlite3.connect(path)
    try:
        dias_inv = sorted({local(t).date() for (t,) in con.execute("SELECT timestamp FROM saj_samples WHERE timestamp>=? AND timestamp<?", (a, b))})
        dias_eval = sorted({local(t).date() for t in evaluables})
        fallas = []
        for i in range(n if dias_eval else 0):
            dia = azar.choice(dias_eval)
            inicio = medianoche(dia) + azar.randrange(7 * 60, 13 * 60) * 60
            fallas.append({"tipo": "parcial", "cadena": 1 + i % 2, "factor": round(azar.uniform(*factor), 3),
                           "inicio": inicio, "fin": inicio + azar.randrange(2, 7) * 3600})
        for i in range(n if dias_eval else 0):
            dia = azar.choice(dias_eval)
            fallas.append({"tipo": "desconectada", "cadena": 1 + i % 2,
                           "inicio": medianoche(dia) + azar.randrange(7 * 60, 13 * 60) * 60, "fin": medianoche(dia) + 18 * 3600})
        for tipo, tabla in (("comunicacion", "saj_meter_samples"), ("comunicacion_inversor", "saj_samples")):
            hechas = intentos = 0
            while hechas < n and intentos < 5000:
                intentos += 1
                dur = azar.choice((15, 30, 60, 120, 240)) * 60
                if tipo == "comunicacion":
                    inicio = azar.randrange(a + 900, b - dur - 900) // 60 * 60
                else:
                    inicio = medianoche(azar.choice(dias_inv)) + azar.randrange(7 * 60, 15 * 60) * 60
                # Solo donde hay lecturas y a más de una hora de un hueco real, para que el hueco detectado sea el inyectado.
                if inicio + dur + 3600 > b or presentes(con, tabla, inicio - 3600, inicio + dur + 3600) < 0.97 * (dur + 7200) / INTERVAL:
                    continue
                fallas.append({"tipo": tipo, "inicio": inicio, "fin": inicio + dur})
                hechas += 1
        primeros = dias_inv[1:max(2, len(dias_inv) // 2)]
        for dia in azar.sample(primeros, min(n, len(primeros))):
            fallas.append({"tipo": "gradual", "tasa": tasa, "inicio": medianoche(dia), "fin": b})
        return fallas
    finally:
        con.close()


# ---------- corrida ----------

def breve(e):
    return {"regla": e["regla"], "inicio_iso": e["inicio_iso"], "titulo": e["titulo"]}


def correr(path, fallas, a, b, sitio, radiacion, evaluables):
    """Una corrida por falla. De los hallazgos nuevos, los de la regla esperada son aciertos (si tocan la
    ventana de la falla) o falsas alarmas; los de otras reglas son colaterales: datos reales que la
    inyección dejó a la vista (p. ej. el contador de errores que sube durante un hueco)."""
    detectar = partial(an.detectar, start=a, end=b, now=b, sitio=sitio, radiacion=radiacion)
    base = detectar(path)
    def conocido(e):
        # Una inyección puede recortar o partir un hallazgo real: sigue siendo el mismo si se solapa con uno de su
        # regla y su fuente (un corte de todo que pisa un hueco real solo del inversor es un hallazgo nuevo).
        return any(x["regla"] == e["regla"] and x["fuente"] == e["fuente"] and x["inicio"] < e["fin"] and x["fin"] > e["inicio"] for x in base["events"])
    corridas = []
    with tempfile.TemporaryDirectory() as tmp:
        copia = Path(tmp) / "falla.sqlite3"
        for falla in fallas:
            shutil.copyfile(path, copia)
            con = sqlite3.connect(copia)
            try:
                inyectar(con, falla)
            finally:
                con.close()
            nuevos = [e for e in detectar(copia)["events"] if not conocido(e)]
            propios = [e for e in nuevos if e["regla"] in ESPERADAS[falla["tipo"]]]
            aciertos = sorted((e for e in propios if e["inicio"] < falla["fin"] and e["fin"] > falla["inicio"]), key=lambda e: e["inicio"])
            retardo = None
            if aciertos:
                e = aciertos[0]
                retardo = max(0, e["inicio"] + DURACION_MINIMA.get(e["regla"], e["fin"] - e["inicio"]) - falla["inicio"])
            corridas.append({**falla, "inicio_iso": local(falla["inicio"]).isoformat(), "fin_iso": local(falla["fin"]).isoformat(),
                             "observable": observable(evaluables, falla["inicio"], falla["fin"]) if falla["tipo"] in ("parcial", "desconectada") else None,
                             "detectada": bool(aciertos), "retardo_s": retardo, "reglas_acierto": sorted({e["regla"] for e in aciertos}),
                             "falsas": [breve(e) for e in propios if e not in aciertos],
                             "colaterales": [breve(e) for e in nuevos if e not in propios]})
    return base, corridas


def resumen(corridas):
    filas = {}
    for tipo in ESPERADAS:
        cs = [c for c in corridas if c["tipo"] == tipo]
        if not cs:
            continue
        det = [c for c in cs if c["detectada"]]
        obs = [c for c in cs if c["observable"]]
        falsas = sum(len(c["falsas"]) for c in cs)
        retardos = [c["retardo_s"] for c in det]
        filas[tipo] = {"inyectadas": len(cs), "detectadas": len(det), "sensibilidad": round(len(det) / len(cs), 3),
                       "observables": len(obs) if cs[0]["observable"] is not None else None,
                       "sensibilidad_observables": round(sum(c["detectada"] for c in obs) / len(obs), 3) if obs else None,
                       "falsas_alarmas": falsas, "colaterales": sum(len(c["colaterales"]) for c in cs), "precision": round(len(det) / (len(det) + falsas), 3) if det or falsas else None,
                       "retardo_mediano_min": round(statistics.median(retardos) / 60, 1) if retardos else None}
    return filas


def sin_inyeccion(base, a, b):
    """Hallazgos del detector sobre los datos tal como son: lo que avisa sin ninguna falla inyectada."""
    semanas = (b - a) / 604800
    por_regla = Counter(e["regla"] for e in base["events"])
    return {"dias": round((b - a) / 86400, 1), "reglas_sin_evaluar": {r["id"]: r["motivo"] for r in base["reglas"] if r["estado"] != "evaluada"},
            "hallazgos": {r: {"total": n, "por_semana": round(n / semanas, 1)} for r, n in sorted(por_regla.items())}}


def evaluar(datos=DATOS, n=30, semilla=2026, factor=(0.7, 0.9), tasa=0.005):
    datos = Path(datos)
    sitio = irradiancia.ubicacion(datos / "ubicacion.json")
    # Días que el satélite no entregó: la regla los trata como sin dato, igual que en la Raspberry, pero sin red.
    radiacion = partial(irradiancia.diaria, cache=datos / "irradiancia.sqlite3", pedir=lambda *_, **__: {})
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "base.sqlite3"
        copia_de_trabajo(datos / "saj.sqlite3", path)
        con = sqlite3.connect(path)
        try:
            primero, ultimo = con.execute("SELECT MIN(timestamp), MAX(timestamp) FROM saj_meter_attempts").fetchone()
        finally:
            con.close()
        b = ultimo + INTERVAL
        a = max(medianoche(local(primero).date()), b - an.MAX_VENTANA)
        evaluables = minutos_evaluables(path, a, b)
        fallas = plan(path, a, b, evaluables, n, semilla, factor, tasa)
        base, corridas = correr(path, fallas, a, b, sitio, radiacion, evaluables)
    return {"periodo": {"inicio": local(a).isoformat(), "fin": local(b).isoformat()}, "semilla": semilla,
            "factor_parcial": list(factor), "tasa_gradual_diaria": tasa,
            "strings": {"minutos_evaluables": len(evaluables), "dias_evaluables": sorted({local(t).date().isoformat() for t in evaluables})},
            "sin_inyeccion": sin_inyeccion(base, a, b), "resumen": resumen(corridas), "corridas": corridas}


def tabla(r):
    def celda(v):
        return "—" if v is None else str(v).replace(".", ",") if isinstance(v, float) else str(v)
    lineas = [f"Periodo: {r['periodo']['inicio'][:16]} a {r['periodo']['fin'][:16]} · semilla {r['semilla']}",
              f"Regla de strings: {r['strings']['minutos_evaluables']} minutos evaluables en {len(r['strings']['dias_evaluables'])} días", "",
              f"{'Falla':<24}{'Iny.':>6}{'Det.':>6}{'Sens.':>8}{'Obs.':>6}{'Sens. obs.':>12}{'Falsas':>8}{'Prec.':>8}{'Colat.':>8}{'Retardo min':>13}"]
    for tipo, f in r["resumen"].items():
        lineas.append(f"{tipo:<24}{f['inyectadas']:>6}{f['detectadas']:>6}{celda(f['sensibilidad']):>8}{celda(f['observables']):>6}"
                      f"{celda(f['sensibilidad_observables']):>12}{f['falsas_alarmas']:>8}{celda(f['precision']):>8}{f['colaterales']:>8}{celda(f['retardo_mediano_min']):>13}")
    s = r["sin_inyeccion"]
    lineas += ["", f"Sin inyección ({celda(s['dias'])} días): " + "; ".join(f"{k} {v['total']} ({celda(v['por_semana'])}/semana)" for k, v in s["hallazgos"].items())]
    lineas += [f"Sin evaluar: {k} — {v}" for k, v in s["reglas_sin_evaluar"].items()]
    return "\n".join(lineas)


def main():
    p = argparse.ArgumentParser(description="Evaluación del detector con fallas sintéticas · trabaja sobre copias")
    p.add_argument("--datos", default=str(DATOS), help="carpeta con saj.sqlite3, irradiancia.sqlite3 y ubicacion.json")
    p.add_argument("--n", type=int, default=30, help="fallas de cada tipo")
    p.add_argument("--semilla", type=int, default=2026)
    p.add_argument("--factor", type=float, nargs=2, default=(0.7, 0.9), metavar=("MIN", "MAX"), help="potencia que conserva la cadena en la falla parcial")
    p.add_argument("--tasa", type=float, default=0.005, help="pérdida diaria de la falla gradual (0.005 es 0,5 por ciento)")
    p.add_argument("--salida", help="archivo JSON con cada corrida (por defecto <datos>/resultados/deteccion.json)")
    args = p.parse_args()
    r = evaluar(args.datos, args.n, args.semilla, tuple(args.factor), args.tasa)
    salida = Path(args.salida) if args.salida else Path(args.datos) / "resultados/deteccion.json"
    salida.parent.mkdir(parents=True, exist_ok=True)
    salida.write_text(json.dumps(r, ensure_ascii=False, indent=1))
    print(tabla(r))
    print(f"\nDetalle de cada corrida: {salida}")


if __name__ == "__main__":
    main()
