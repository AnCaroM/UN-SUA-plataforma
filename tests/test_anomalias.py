"""Detector de anomalías sobre una base sintética. Sin red ni equipos."""
import json
from datetime import date, datetime, timedelta

import pytest

from unsua import anomalias as an, sajfallas
from unsua.demand import setup as setup_meter
from unsua.saj import ZONE, connect

T0 = int(datetime(2026, 12, 1, 0, 0, tzinfo=ZONE).timestamp())   # medianoche en Bogotá
NORMAL_INV = {"status": 2, "error_count": 10, "pv1_current_a": 8.0, "pv2_current_a": 6.0, "residual_current_ma": 1,
              "neutral_earth_v": 1.0, "heatsink_temperature_c": 40.0, "daily_energy_kwh": 5.0,
              **{f"fault_word_{i}": 0 for i in range(1, 7)}}
NORMAL_MET = {"meter_l1_voltage_v": 120.0, "meter_l2_voltage_v": 121.0, "meter_l3_voltage_v": 122.0,
              "meter_l1_frequency_hz": 60.0, "meter_l2_frequency_hz": 60.0, "meter_l3_frequency_hz": 60.0, "demand_power_w": 300}


class Base:
    def __init__(self, path):
        self.path = path
        self.con = connect(path)
        setup_meter(self.con)

    def inv(self, t, **v):
        self.con.execute("INSERT OR REPLACE INTO saj_samples VALUES (?,?)", (t, json.dumps({"values": {**NORMAL_INV, **v}})))
        self.con.execute("INSERT OR REPLACE INTO saj_attempts (timestamp,ok,error,interval_seconds) VALUES (?,1,NULL,60)", (t,))

    def met(self, t, **v):
        self.con.execute("INSERT OR REPLACE INTO saj_meter_samples VALUES (?,?)", (t, json.dumps({"values": {**NORMAL_MET, **v}})))
        self.con.execute("INSERT OR REPLACE INTO saj_meter_attempts VALUES (?,1,NULL)", (t,))

    def fallo(self, t, error="Sin conexión con el vatímetro a través del SEC-C"):
        self.con.execute("INSERT OR REPLACE INTO saj_meter_attempts VALUES (?,0,?)", (t, error))

    def minutos(self, desde, n, inv=None, met=None):
        for i in range(n):
            t = desde + 60 * i
            if inv is not None:
                self.inv(t, **inv)
            if met is not None:
                self.met(t, **met)

    def detectar(self, start, end, **kw):
        self.con.commit()
        return an.detectar(self.path, start, end, now=end, sitio=None, **kw)


@pytest.fixture
def base(tmp_path):
    return Base(tmp_path / "saj.sqlite3")


def reglas(r):
    return {x["id"]: x for x in r["reglas"]}


def de(r, regla):
    return [e for e in r["events"] if e["regla"] == regla]


def test_codigos_saj_v72():
    # 0x6017 (palabra 4) bit 11 y bit 9: baja tensión en L2 y L1, como en los episodios reales.
    assert [f["codigo"] for f in sajfallas.decodificar([0, 0, 0, 2048, 0, 0])] == [12]
    f = sajfallas.decodificar([0, 0, 0, 512, 0, 0])[0]
    assert (f["codigo"], f["registro"], f["bit"]) == (10, "0x6017", 9)
    assert [f["codigo"] for f in sajfallas.decodificar([0, 0x4000, 0x8000, 0, None, 0])] == [32, 44]
    assert sajfallas.decodificar([0] * 6) == []
    assert sajfallas.decodificar([0, 0x0080, 0, 0, 0, 0]) == []        # bit reservado


def test_sin_problemas_todas_las_reglas_dicen_si_se_evaluaron(base):
    base.minutos(T0 + 8 * 3600, 60, inv={}, met={})
    r = base.detectar(T0 + 8 * 3600, T0 + 9 * 3600)
    assert r["available"] and r["count"] == 0
    estados = reglas(r)
    assert set(estados) == set(an.REGLAS)
    assert estados["tension_red"]["estado"] == "evaluada"
    assert estados["produccion_dia"]["estado"] == "sin_evaluar" and "ubicacion" in estados["produccion_dia"]["motivo"]
    assert estados["strings_pv"]["estado"] == "sin_evaluar"
    assert "Producción del día frente a la radiación" in r["unevaluated"]


def test_tension_baja_un_evento_por_dia_con_duracion_minima(base):
    ini = T0 + 10 * 3600
    base.minutos(ini, 240, met={})
    base.met(ini + 60 * 10, meter_l2_voltage_v=107.0)                   # 1 minuto: no cuenta (CREG: más de 1 min)
    for i in range(30, 33):
        base.met(ini + 60 * i, meter_l2_voltage_v=105.0)                # 3 minutos
    for i in range(100, 105):
        base.met(ini + 60 * i, meter_l2_voltage_v=101.5)                # 5 minutos bajo 0,85 pu
    base.met(ini + 60 * 105, meter_l2_voltage_v=108.5)                  # histéresis: sigue dentro del episodio
    r = base.detectar(ini, ini + 240 * 60)
    [e] = de(r, "tension_red")
    assert e["severidad"] == "alert" and e["titulo"] == "Tensión baja en la red"
    assert len(e["episodios"]) == 2 and e["episodios"][1]["minutos"] == 6
    assert e["minutos"] == 9 and e["valor_pico"] == 101.5 and "L2 101,5 V" in e["detalle"]


def test_falla_err12_se_cruza_con_el_vatimetro_y_absorbe_el_contador(base):
    ini = T0 + 12 * 3600
    base.minutos(ini, 60, inv={}, met={})
    for i in range(20, 24):
        base.inv(ini + 60 * i, status=3, fault_word_4=2048, error_count=11)
        base.met(ini + 60 * i, meter_l2_voltage_v=101.2)
    base.minutos(ini + 60 * 24, 36, inv={"error_count": 11})
    r = base.detectar(ini, ini + 3600)
    [f] = de(r, "falla_inversor")
    assert f["severidad"] == "warning" and f["valor_pico"] == [12]
    assert "Err12 Tensión baja en L2 (0x6017, bit 11)" in f["detalle"]
    assert "el vatímetro midió 101,2 V en L2" in f["detalle"]
    assert "subió de 10 a 11 (+1)" in f["detalle"]
    assert de(r, "contador_errores") == []                              # quedó dentro de la falla


def test_falla_sin_codigo_corta_es_informativa_y_30_min_en_el_dia_es_alerta(base):
    base.minutos(T0 + 6 * 3600, 2, inv={"status": 3})
    base.minutos(T0 + 7 * 3600, 2, inv={})
    base.minutos(T0 + 12 * 3600, 31, inv={"status": 3, "fault_word_4": 2048})
    r = base.detectar(T0, T0 + 86400)
    sev = sorted(e["severidad"] for e in de(r, "falla_inversor"))
    assert sev == ["alert", "info"]


def test_contador_de_errores_solo(base):
    base.minutos(T0 + 9 * 3600, 5, inv={})
    base.minutos(T0 + 9 * 3600 + 300, 5, inv={"error_count": 57})
    [e] = de(base.detectar(T0, T0 + 86400), "contador_errores")
    assert e["severidad"] == "info" and "de 10 a 57 (+47)" in e["detalle"]


def test_sin_lecturas_con_causa_y_alerta_desde_dos_horas(base):
    ini = T0 + 6 * 3600
    base.minutos(ini, 10, met={})
    for i in range(10, 25):                                             # 15 min sin conexión
        base.fallo(ini + 60 * i)
    base.minutos(ini + 25 * 60, 10, met={})
    # 3 h sin ningún intento (recolector detenido), luego datos otra vez
    base.minutos(ini + 35 * 60 + 3 * 3600, 5, met={})
    r = base.detectar(ini, ini + 35 * 60 + 3 * 3600 + 300)
    eventos = sorted(de(r, "sin_datos"), key=lambda e: e["inicio"])
    assert [e["severidad"] for e in eventos] == ["warning", "alert"]
    assert eventos[0]["minutos"] == 15 and "SEC-C" in eventos[0]["detalle"]
    assert "No hubo intentos" in eventos[1]["detalle"]


def test_sin_lecturas_solo_del_inversor_en_horas_de_sol(base):
    # Inversor y vatímetro de 6:00 a 10:00; el inversor falla 40 min a las 9:00. De noche no se mira.
    base.minutos(T0 + 6 * 3600, 240, met={})
    base.minutos(T0 + 6 * 3600, 180, inv={})
    for i in range(40):
        base.con.execute("INSERT OR REPLACE INTO saj_attempts VALUES (?,0,?,60)", (T0 + 9 * 3600 + 60 * i, "Comunicación SAJ: sin respuesta"))
    base.minutos(T0 + 9 * 3600 + 40 * 60, 20, inv={})
    r = base.detectar(T0, T0 + 10 * 3600)
    [e] = de(r, "sin_datos")
    assert e["titulo"] == "Sin lecturas del inversor" and e["severidad"] == "warning" and e["minutos"] == 40
    assert e["fuente"] == "inversor" and "40 intentos fallidos" in e["detalle"] and "sin respuesta" in e["detalle"]
    assert "el vatímetro sí respondió" in e["detalle"]


def _hueco_del_inversor(base, minutos_vatimetro):
    """Inversor de 8:00 a 10:00 con 40 min sin lecturas a las 9:00; el vatímetro, en los minutos dados de 8:00 a 10:00."""
    base.minutos(T0 + 8 * 3600, 60, inv={})
    base.minutos(T0 + 9 * 3600 + 40 * 60, 20, inv={})
    for i in minutos_vatimetro:
        base.met(T0 + 8 * 3600 + 60 * i)
    [e] = [e for e in de(base.detectar(T0 + 8 * 3600, T0 + 10 * 3600), "sin_datos") if e["fuente"] == "inversor"]
    assert e["minutos"] == 40
    return e["detalle"]


def test_hueco_del_inversor_con_el_vatimetro_a_medias(base):
    # Una lectura del vatímetro cada 3 minutos: no hay hueco de todo, pero sí menos de la mitad de lecturas.
    assert "el vatímetro respondió solo en parte" in _hueco_del_inversor(base, range(0, 120, 3))


def test_hueco_del_inversor_antes_de_capturar_el_vatimetro(base):
    # El vatímetro empieza a las 9:40: no se puede decir que respondiera mientras faltaba el inversor.
    detalle = _hueco_del_inversor(base, range(100, 120))
    assert "tampoco hay lecturas del vatímetro en ese tramo" in detalle and "sí respondió" not in detalle


def test_hueco_de_todo_no_se_repite_como_hueco_del_inversor(base):
    base.minutos(T0 + 8 * 3600, 30, inv={}, met={})
    base.minutos(T0 + 9 * 3600, 30, inv={}, met={})      # 30 min sin nada en medio
    r = base.detectar(T0 + 8 * 3600, T0 + 9 * 3600 + 1800)
    [e] = de(r, "sin_datos")
    assert e["titulo"] == "Sin lecturas" and e["minutos"] == 30


def test_sin_lecturas_en_curso_hasta_ahora(base):
    base.minutos(T0, 10, met={})
    r = base.detectar(T0, T0 + 3600)
    [e] = de(r, "sin_datos")
    assert e["en_curso"] and e["titulo"] == "Sin lecturas (sigue)"


def test_frecuencia_y_umbrales_del_inversor(base):
    ini = T0 + 10 * 3600
    base.minutos(ini, 30, inv={}, met={})
    base.met(ini + 60, meter_l1_frequency_hz=60.3)
    base.inv(ini + 120, residual_current_ma=35)
    base.inv(ini + 180, neutral_earth_v=19.4)
    base.minutos(ini + 600, 5, inv={"heatsink_temperature_c": 61.0})
    r = base.detectar(ini, ini + 1800)
    assert de(r, "frecuencia_red")[0]["valor_pico"] == 60.3
    assert de(r, "corriente_residual")[0]["severidad"] == "alert"
    assert de(r, "neutro_tierra")[0]["severidad"] == "info"
    assert de(r, "temperatura")[0]["minutos"] == 5


def test_strings_detecta_pv2_bajo_frente_a_su_historial(base):
    for d in range(10):                                                 # 10 días de historial normal
        base.minutos(T0 + d * 86400 + 11 * 3600, 60, inv={"pv2_current_a": 6.0 + (d % 3) * .05})
    dia = T0 + 10 * 86400 + 11 * 3600
    base.minutos(dia, 60, inv={"pv2_current_a": 3.0})                   # PV2 rinde la mitad una hora
    r = base.detectar(dia - 3600, dia + 3600)
    [e] = de(r, "strings_pv")
    assert "PV2" in e["titulo"] and e["minutos"] == 60
    # Un día normal no dispara
    assert de(base.detectar(T0 + 9 * 86400, T0 + 10 * 86400), "strings_pv") == []


def test_produccion_baja_con_radiacion_satelital(base):
    dias = 8
    for d in range(dias):
        kwh = 4.0 if d == dias - 1 else 10.0
        base.minutos(T0 + d * 86400 + 17 * 3600, 2, inv={"daily_energy_kwh": kwh})
    rad = {(date(2026, 12, 1) + timedelta(days=d)).isoformat(): 4.0 for d in range(dias)}
    llamadas = []
    def radiacion(inicio, fin, hoy, sitio):
        llamadas.append((inicio, fin, hoy, sitio))
        return rad
    base.con.commit()
    fin = T0 + dias * 86400
    r = an.detectar(base.path, fin - 86400, fin, now=fin + 3600, sitio={"lat": 5.5, "lon": -73.4}, radiacion=radiacion)
    [e] = de(r, "produccion_dia")
    assert e["fuente"] == "satelite" and "4,0 kWh con 4,00 kWh/m²" in e["detalle"] and "Open-Meteo" in e["detalle"]
    assert reglas(r)["produccion_dia"]["estado"] == "evaluada"
    assert llamadas[0][3] == {"lat": 5.5, "lon": -73.4}


def test_consumo_de_base_tres_noches_seguidas(base):
    for d in range(14):
        alto = d >= 10 and d <= 12
        base.minutos(T0 + d * 86400, 300, met={"demand_power_w": 500 if alto else 250})
    r = base.detectar(T0 + 10 * 86400, T0 + 14 * 86400)
    [e] = de(r, "consumo_base")
    assert "3 noches" in e["detalle"] and e["valor_pico"] == 500


def test_filtro_de_severidad_y_limites(base):
    base.minutos(T0 + 6 * 3600, 2, inv={"status": 3})
    assert base.detectar(T0, T0 + 86400, min_severity="warning")["count"] == 0
    with pytest.raises(ValueError):
        an.detectar(base.path, T0, T0 + 31 * 86400, now=T0 + 31 * 86400)
    with pytest.raises(ValueError):
        an.detectar(base.path, T0, T0 + 3600, min_severity="todo", now=T0 + 3600)


def test_sin_base_no_crea_archivo(tmp_path):
    p = tmp_path / "nada.sqlite3"
    assert an.detectar(p, T0, T0 + 3600, now=T0 + 3600)["available"] is False
    assert not p.exists()
