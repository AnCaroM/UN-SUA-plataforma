"""Radiación solar diaria por satélite (Open-Meteo, «Satellite Radiation API»).

Sirve para una sola cosa: distinguir un día de poca producción por nubes de uno
con un problema. Solo se envían a Open-Meteo las coordenadas de
`data/ubicacion.json`, redondeadas a 2 decimales (~1 km), sin dirección ni nombre.
Los datos son CC BY 4.0 (https://open-meteo.com/en/licence) y el uso gratuito es
solo no comercial. Sobre América del Sur provienen de GOES-19 (desde abril de 2025).
Su precisión horaria en montaña no está validada: se usa solo el total del día.
Los días completos se guardan en `data/irradiancia.sqlite3` y no se vuelven a pedir.
"""
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .saj import ROOT

URL = "https://satellite-api.open-meteo.com/v1/archive"
UBICACION = ROOT / "data/ubicacion.json"
CACHE = ROOT / "data/irradiancia.sqlite3"
ATRIBUCION = "Radiación solar: Open-Meteo (CC BY 4.0), satélite GOES-19"


class IrradianciaError(RuntimeError):
    """Motivo seguro de mostrar por el que no hay radiación satelital."""


def ubicacion(path=UBICACION):
    """{lat, lon, inclinacion?, azimut?} con lat/lon redondeadas, o None si no está configurada."""
    path = Path(path)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text())
        lat, lon = round(float(data["lat"]), 2), round(float(data["lon"]), 2)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise IrradianciaError("data/ubicacion.json no es válido: debe tener lat y lon") from exc
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise IrradianciaError("Coordenadas fuera de rango en data/ubicacion.json")
    result = {"lat": lat, "lon": lon}
    if data.get("inclinacion") is not None and data.get("azimut") is not None:
        # Convención de Open-Meteo: azimut 0° = sur, -90° = este, 90° = oeste.
        result["inclinacion"], result["azimut"] = float(data["inclinacion"]), float(data["azimut"])
    return result


def _pedir(sitio, inicio, fin, timeout=5):
    params = {"latitude": sitio["lat"], "longitude": sitio["lon"], "hourly": "shortwave_radiation",
              "models": "satellite_radiation_seamless", "timezone": "America/Bogota",
              "start_date": inicio.isoformat(), "end_date": fin.isoformat()}
    if "inclinacion" in sitio:
        params.update(hourly="global_tilted_irradiance", tilt=sitio["inclinacion"], azimuth=sitio["azimut"])
    try:
        with urlopen(Request(f"{URL}?{urlencode(params)}", headers={"User-Agent": "UN-SUA monitor"}), timeout=timeout) as r:
            return json.load(r)
    except (OSError, ValueError) as exc:
        raise IrradianciaError("No se pudo consultar la radiación satelital") from exc


HORAS_CENTRALES = (8, 16)


def por_dia(respuesta):
    """kWh/m² por fecha, solo de días con las horas centrales (08:00 a 16:00) completas.

    El satélite suele dejar sin dato la hora de las 06:00, con el sol muy bajo. Las
    horas de los extremos sin dato cuentan como 0: aportan poco y el sesgo es el mismo
    todos los días, y la regla compara cada día con los anteriores.
    """
    horas = respuesta.get("hourly") or {}
    clave = next((k for k in ("global_tilted_irradiance", "shortwave_radiation") if k in horas), None)
    if not clave:
        return {}
    dias = {}
    for t, w in zip(horas.get("time", []), horas[clave]):
        dia, hora = t[:10], int(t[11:13])
        d = dias.setdefault(dia, {"suma": 0.0, "faltan": 0})
        if w is None:
            d["faltan"] += HORAS_CENTRALES[0] <= hora <= HORAS_CENTRALES[1]
        else:
            d["suma"] += w  # media horaria en W/m² → Wh/m²
    return {dia: round(d["suma"] / 1000, 3) for dia, d in dias.items() if not d["faltan"]}


def diaria(inicio, fin, hoy, sitio, cache=CACHE, pedir=_pedir):
    """Radiación diaria (kWh/m²) de los días completos en [inicio, fin], sin incluir hoy."""
    fin = min(fin, hoy - timedelta(days=1))
    if inicio > fin:
        return {}
    variable = "gti" if "inclinacion" in sitio else "ghi"
    llave = (variable, sitio["lat"], sitio["lon"])
    con = sqlite3.connect(cache)
    try:
        con.execute("CREATE TABLE IF NOT EXISTS radiacion (fecha TEXT, variable TEXT, lat REAL, lon REAL, kwh_m2 REAL, PRIMARY KEY (fecha, variable, lat, lon))")
        guardado = {f: v for f, v in con.execute("SELECT fecha, kwh_m2 FROM radiacion WHERE variable=? AND lat=? AND lon=? AND fecha BETWEEN ? AND ?", (*llave, inicio.isoformat(), fin.isoformat()))}
        todos = [(inicio + timedelta(days=i)).isoformat() for i in range((fin - inicio).days + 1)]
        faltan = [d for d in todos if d not in guardado]
        if faltan:
            nuevos = por_dia(pedir(sitio, date.fromisoformat(faltan[0]), date.fromisoformat(faltan[-1])))
            with con:
                con.executemany("INSERT OR REPLACE INTO radiacion VALUES (?,?,?,?,?)", [(d, *llave, v) for d, v in nuevos.items() if d in faltan])
            guardado.update({d: v for d, v in nuevos.items() if d in faltan})
        return {d: guardado[d] for d in todos if d in guardado}
    finally:
        con.close()
