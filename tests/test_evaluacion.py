"""Piezas de la evaluación experimental que deciden un resultado: inyección de fallas y lectura de cifras."""
import json
import sqlite3

import pytest

from evaluacion import asistente as A, deteccion as D


def base(path, filas):
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE saj_samples (timestamp INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
    con.execute("CREATE TABLE saj_meter_samples (timestamp INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
    con.execute("CREATE TABLE saj_attempts (timestamp INTEGER PRIMARY KEY, ok INTEGER NOT NULL, error TEXT, interval_seconds INTEGER)")
    con.execute("CREATE TABLE saj_meter_attempts (timestamp INTEGER PRIMARY KEY, ok INTEGER NOT NULL, error TEXT)")
    for t, v in filas:
        con.execute("INSERT INTO saj_samples VALUES (?,?)", (t, json.dumps({"values": v})))
        con.execute("INSERT INTO saj_attempts VALUES (?,1,NULL,60)", (t,))
        con.execute("INSERT INTO saj_meter_samples VALUES (?,?)", (t, json.dumps({"values": {"demand_power_w": 500}})))
        con.execute("INSERT INTO saj_meter_attempts VALUES (?,1,NULL)", (t,))
    con.commit()
    return con


def valores(con, t):
    return json.loads(con.execute("SELECT payload FROM saj_samples WHERE timestamp=?", (t,)).fetchone()[0])["values"]


NORMAL = {"pv1_voltage_v": 500.0, "pv1_current_a": 8.0, "pv1_power_w": 4000, "pv2_voltage_v": 350.0, "pv2_current_a": 6.0, "pv2_power_w": 2100,
          "ac_power_w": 5900, "daily_energy_kwh": 10.0}


def test_parcial_solo_toca_la_cadena_y_la_ventana(tmp_path):
    con = base(tmp_path / "b.sqlite3", [(0, NORMAL), (60, NORMAL), (120, NORMAL)])
    D.inyectar(con, {"tipo": "parcial", "cadena": 2, "factor": 0.8, "inicio": 60, "fin": 120})
    assert valores(con, 0) == NORMAL and valores(con, 120) == NORMAL
    v = valores(con, 60)
    assert v["pv2_current_a"] == 4.8 and v["pv2_power_w"] == 1680
    assert v["pv1_current_a"] == 8.0 and v["pv2_voltage_v"] == 350.0


def test_desconectada_deja_tension_en_cero_para_no_parecer_recorte(tmp_path):
    con = base(tmp_path / "b.sqlite3", [(0, NORMAL)])
    D.inyectar(con, {"tipo": "desconectada", "cadena": 1, "inicio": 0, "fin": 60})
    v = valores(con, 0)
    assert (v["pv1_voltage_v"], v["pv1_current_a"], v["pv1_power_w"]) == (0, 0, 0)
    assert v["pv2_current_a"] == 6.0


def test_comunicacion_borra_muestras_y_deja_intentos_fallidos(tmp_path):
    con = base(tmp_path / "b.sqlite3", [(0, NORMAL), (60, NORMAL)])
    D.inyectar(con, {"tipo": "comunicacion", "inicio": 60, "fin": 120})
    assert con.execute("SELECT COUNT(*) FROM saj_samples").fetchone()[0] == 1
    assert con.execute("SELECT COUNT(*) FROM saj_meter_samples").fetchone()[0] == 1
    assert con.execute("SELECT ok FROM saj_attempts WHERE timestamp=60").fetchone()[0] == 0


def test_gradual_acumula_la_perdida_por_dia(tmp_path):
    dia = D.medianoche(D.local(0).date()) + 86400
    con = base(tmp_path / "b.sqlite3", [(dia + 3600, NORMAL), (dia + 86400 + 3600, NORMAL)])
    D.inyectar(con, {"tipo": "gradual", "tasa": 0.1, "inicio": dia, "fin": dia + 2 * 86400})
    assert valores(con, dia + 3600)["ac_power_w"] == 5310            # −10 % el primer día
    assert valores(con, dia + 86400 + 3600)["ac_power_w"] == 4720    # −20 % el segundo


@pytest.mark.parametrize("texto,esperado", [
    ("12,75 kWh", {12.75}),
    ("1.317 W", {1.317, 1317.0}),
    ("$ 9.391.900", {9391900.0}),
    ("41607.2 kWh", {41607.2}),
    ("1.234,5", {1234.5}),
])
def test_lee_cifras_en_espanol_y_en_ingles(texto, esperado):
    assert A.numeros(texto)[0][1] == esperado


def test_cifra_sin_respaldo_se_marca_y_la_redondeada_no():
    respaldo = A.todas({"total": 11.04, "points": [{"time": "2026-12-03T14:00:00-05:00", "value": 946}]})
    assert A.sin_respaldo("Ayer se generaron 11,0 kWh; a las 14:00 había 0,95 kW.", respaldo) == []
    assert A.sin_respaldo("Ayer se generaron 13,4 kWh.", respaldo) == ["13,4"]
