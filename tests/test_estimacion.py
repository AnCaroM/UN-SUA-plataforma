"""Estimación de la próxima factura: lecturas físicas, SEC-C y cargos de la última factura."""
from datetime import datetime

import pytest

from unsua import estimacion, medidor
from unsua.agent_tools import MonitoringTools
from unsua.saj import ZONE, connect
from test_demand import NIGHT, adapter
from unsua.demand import poll_meter

CIERRE = int(datetime(2026, 11, 24, 10, 0, tzinfo=ZONE).timestamp())
DIA = 86400


@pytest.fixture
def dbs(tmp_path):
    return tmp_path / "medidor.sqlite3", tmp_path / "saj.sqlite3"


def preparar(med_db, cargos=None, lecturas=((CIERRE, 1000.0), (CIERRE + 8 * DIA, 1128.0)), valor_excedentes=None):
    con = medidor.connect(med_db)
    now = CIERRE + 20 * DIA
    medidor.configure(con, {"tipo": "convencional", "exportacion": "sin_confirmar"}, now)
    for t, v in lecturas:
        medidor.save_reading(con, {"timestamp": t, "importacion_kwh": v}, now)
    cargos = [{"concepto": "Contribución", "tipo": "variable", "valor": 20000.0},
              {"concepto": "Penalización Prog Ahorro", "tipo": "variable", "valor": 50000.0},
              {"concepto": "Alumbrado público", "tipo": "otro", "valor": 10000.0}] if cargos is None else cargos
    # 100 kWh × 1000 $/kWh = 100.000 de energía; total con 5.000 sin desglosar.
    medidor.save_bill(con, {"desde": "2026-10-25", "hasta": "2026-11-24", "lectura_anterior": 900, "lectura_actual": 1000,
                            "consumo_kwh": 100, "tarifa_kwh": 1000, "cargos": cargos, "valor_excedentes": valor_excedentes,
                            "total": 185000}, now)
    con.close()


def test_proyecta_con_lecturas_fisicas_y_separa_lo_que_no_conoce(dbs):
    med_db, saj_db = dbs
    preparar(med_db)
    r = estimacion.estimar(med_db, saj_db, now=CIERRE + 15 * DIA)
    assert r["available"] and r["periodo"]["lectura"] == "2026-12-24" and r["periodo"]["fecha_lectura_supuesta"]
    c = r["consumo"]
    # 128 kWh en 8 días = 16 kWh/día; quedan 22 días hasta el 24 de dic. a mediodía (lectura a las 10:00).
    assert c["kwh_dia"] == 16.0 and c["fuente_conocido"] == "medidor físico" and c["rango_kwh"] is None
    assert c["proyectado_kwh"] == round(128 + 16 * (22 + 2 / 24))
    v = r["valor"]
    cargos = {x["concepto"]: x for x in v["cargos"]}
    assert cargos["Contribución"]["porcentaje"] == 0.2 and cargos["Contribución"]["como"].startswith("20 %")
    assert cargos["Alumbrado público"]["valor"] == 10000
    assert cargos["Cobros sin desglosar en la factura registrada"]["valor"] == 5000
    assert v["total"] == round(v["energia"] * 1.2 + 15000)
    [fuera] = r["no_incluidos"]
    assert fuera["concepto"] == "Penalización Prog Ahorro" and r["total_si_se_repiten"] == v["total"] + 50000
    assert any("cambia cada mes" in s for s in r["supuestos"])


def test_fecha_de_lectura_indicada_y_validada(dbs):
    med_db, saj_db = dbs
    preparar(med_db)
    r = estimacion.estimar(med_db, saj_db, now=CIERRE + 15 * DIA, fecha_lectura="2026-12-20")
    assert r["periodo"]["dias"] == 26 and not r["periodo"]["fecha_lectura_supuesta"]
    assert r["consumo"]["proyectado_kwh"] < estimacion.estimar(med_db, saj_db, now=CIERRE + 15 * DIA)["consumo"]["proyectado_kwh"]
    with pytest.raises(ValueError):
        estimacion.estimar(med_db, saj_db, now=CIERRE + 15 * DIA, fecha_lectura="2026-11-20")


def test_usa_el_sec_c_cuando_no_hay_lecturas_y_da_rango(dbs):
    med_db, saj_db = dbs
    preparar(med_db, lecturas=())
    hoy = datetime(2026, 12, 9, 0, 0, tzinfo=ZONE)
    inicio = int(hoy.timestamp()) - 6 * DIA
    a, _ = adapter(NIGHT)                                   # 2142 W importados todo el día
    poll_meter(a, saj_db, inicio)
    con = connect(saj_db)                                   # la misma muestra real, copiada a cada minuto
    payload = con.execute("SELECT payload FROM saj_meter_samples").fetchone()[0]
    with con:
        con.executemany("INSERT INTO saj_meter_samples VALUES (?,?)", [(inicio + m * 60, payload) for m in range(1, 6 * 1440)])
    con.close()
    r = estimacion.estimar(med_db, saj_db, now=int(hoy.timestamp()) + 3600)
    assert r["available"], r
    assert r["consumo"]["kwh_dia_fuente"].startswith("mediana de") and r["consumo"]["dias_sec_c"] == 6
    assert r["consumo"]["rango_kwh"] is not None and r["valor"]["rango_total"][0] <= r["valor"]["total"] <= r["valor"]["rango_total"][1]


def test_sin_datos_lo_dice(dbs):
    med_db, saj_db = dbs
    assert estimacion.estimar(med_db, saj_db, now=CIERRE)["available"] is False
    assert not med_db.exists()
    preparar(med_db, lecturas=())
    r = estimacion.estimar(med_db, saj_db, now=CIERRE + 2 * DIA)
    assert r["available"] is False and "lecturas" in r["reason"]
    r = estimacion.estimar(med_db, saj_db, now=CIERRE + 40 * DIA)
    assert r["available"] is False and "Registra la factura nueva" in r["reason"]


def test_herramienta_del_asistente(dbs):
    med_db, saj_db = dbs
    preparar(med_db)
    t = MonitoringTools(path=saj_db, now=datetime.fromtimestamp(CIERRE + 15 * DIA, ZONE), medidor_path=med_db)
    r = t.estimate_bill()
    assert r["available"] and r["valor"]["total"] > 0
    assert t.estimate_bill(reading_date="2026-12-20")["periodo"]["dias"] == 26
