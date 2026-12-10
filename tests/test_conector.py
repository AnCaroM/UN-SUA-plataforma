"""Conector MCP: herramientas de consulta y de escritura con bases temporales, sin red."""
import json
from datetime import datetime

import anyio
import pytest
from mcp.client import Client

from unsua import facturas, medidor
from unsua.conector import registro
from unsua.conector.config import Config
from unsua.conector.servidor import crear
from unsua.saj import ZONE
from test_anomalias import NORMAL_INV, Base
from test_medidor import capture
from test_demand import frame

AHORA = int(datetime(2026, 12, 9, 12, 0, tzinfo=ZONE).timestamp())
EBSA = {"mes": "2026-11", "desde": "2026-10-18", "hasta": "2026-11-24", "cuenta": "123", "documento": "D-1", "totalPagar": 1858410,
        "cliente": {"nombre": "Cliente de prueba", "direccion": "Calle 1"},
        "activa": {"anterior": 40534, "actual": 41478, "consumoMes": 944, "totalConsumo": 944},
        "liquidacion": {"valorUnitario": 956.8596, "porcentaje": 20},
        "detalle": [{"concepto": "Valor factura periodo", "valor": 903275}, {"concepto": "CONTRIBUCIONES", "valor": 180655},
                    {"concepto": "Penalización Prog Ahorro", "valor": 638991}],
        "externos": [{"concepto": "Alumbrado público", "valor": 135491}]}


class Planta(Base):
    """Inversor como en las anomalías (con la hora en la muestra); vatímetro con tramas reales del SEC-C."""

    def inv(self, t, **v):
        self.con.execute("INSERT OR REPLACE INTO saj_samples VALUES (?,?)", (t, json.dumps({"timestamp": t, "source": "saj_modbus_tcp", "device": {"serial": "PRUEBA"}, "values": {**NORMAL_INV, **v}})))
        self.con.execute("INSERT OR REPLACE INTO saj_attempts (timestamp,ok,error,interval_seconds) VALUES (?,1,NULL,60)", (t,))


@pytest.fixture
def config(tmp_path, monkeypatch):
    monkeypatch.setattr("unsua.conector.consultas.ahora", lambda: AHORA)
    base = Planta(tmp_path / "saj.sqlite3")
    base.minutos(AHORA - 3 * 3600, 180, inv={})
    base.con.commit()
    capture(tmp_path / "saj.sqlite3", [(AHORA - 3 * 3600 + 60 * i, frame(3000, 500)) for i in range(180)])
    medidor.apply({"accion": "configurar", "tipo": "convencional", "exportacion": "retrocede", "marca": "PAFAL"}, tmp_path / "medidor.sqlite3",
                  tmp_path / "saj.sqlite3", now=AHORA - 20 * 86400)
    medidor.apply({"accion": "lectura", "timestamp": AHORA - 15 * 86400, "importacion_kwh": 41478.1}, tmp_path / "medidor.sqlite3",
                  tmp_path / "saj.sqlite3", now=AHORA - 15 * 86400)
    facturas.apply({"accion": "guardar", "datos": EBSA}, tmp_path / "facturas.sqlite3", now=AHORA - 10 * 86400)
    return Config(saj_db=tmp_path / "saj.sqlite3", medidor_db=tmp_path / "medidor.sqlite3", facturas_db=tmp_path / "facturas.sqlite3",
                  registro_db=tmp_path / "conector.sqlite3", escritura=frozenset({"local"}))


def usar(config, pasos, stdio=True):
    """Ejecuta [(herramienta, argumentos)] y devuelve [(es_error, dict o texto)]."""
    salida = []

    async def correr():
        async with Client(crear(config, stdio=stdio)) as c:
            for nombre, args in pasos:
                r = await c.call_tool(nombre, args)
                texto = r.content[0].text if r.content else ""
                salida.append((r.is_error, texto if r.is_error else json.loads(texto)))
    anyio.run(correr)
    return salida


def herramientas(config):
    async def correr():
        async with Client(crear(config, stdio=True)) as c:
            return (await c.list_tools()).tools
    return anyio.run(correr)


def test_herramientas_con_titulo_y_marcas(config):
    t = {x.name: x for x in herramientas(config)}
    assert len(t) == 27 and all(x.title and x.annotations.title for x in t.values())
    assert all(len(n) <= 64 for n in t)
    assert t["estado_actual"].annotations.read_only_hint is True
    assert t["registrar_lectura_medidor"].annotations.read_only_hint is False
    for n in ("borrar_lectura_medidor", "editar_factura_ebsa", "configurar_medidor", "borrar_factura_ebsa"):
        assert t[n].annotations.destructive_hint is True, n
    # El esquema de la ficha EBSA sale de facturas.FIELDS y GROUPS.
    datos = t["registrar_factura_ebsa"].input_schema
    assert "datos" in datos["properties"]


def test_consultas_basicas(config):
    r = dict(zip(["info", "estado", "captura", "hist", "medidor", "lecturas", "ebsa", "ficha", "alertas", "balance"], usar(config, [
        ("info_sistema", {}), ("estado_actual", {}), ("estado_captura", {}),
        ("historico", {"variable": "heatsink_temperature_c", "desde": "2026-12-09T09:00", "hasta": "2026-12-09T12:00"}),
        ("medidor_resumen", {}), ("lecturas_medidor", {}), ("facturas_ebsa", {}), ("factura_ebsa", {"id": 1}),
        ("alertas", {"desde": "2026-12-09", "hasta": "2026-12-09T12:00"}),
        ("balance_energia", {"desde": "2026-12-09T09:00", "hasta": "2026-12-09T12:00"}),
    ])))
    assert not any(e for e, _ in r.values()), [v for e, v in r.values() if e]
    assert r["info"][1]["datos"]["inversor"]["muestras"] == 180
    assert r["estado"][1]["inversor"]["captura"] == "active"
    assert r["hist"][1]["summary"]["mean"] == 40.0
    assert r["medidor"][1]["medidor"]["marca"] == "PAFAL"
    assert r["lecturas"][1]["total"] == 1
    assert r["ebsa"][1]["facturas"][0]["total_pagar"] == 1858410
    assert r["ficha"][1]["datos"]["cliente"]["nombre"] == "Cliente de prueba"
    assert r["alertas"][1]["disponible"] and {x["id"] for x in r["alertas"][1]["reglas"]}
    assert r["balance"][1]["importado_kwh"] is not None and r["balance"][1]["cobertura"] == 1.0


def test_hasta_futuro_se_recorta_a_ahora(config):
    # Claude suele pedir «hasta» el final del día: se responde con los datos hasta ahora.
    r = usar(config, [
        ("historico", {"variable": "heatsink_temperature_c", "desde": "2026-12-09T09:00", "hasta": "2026-12-09T23:59"}),
        ("alertas", {"desde": "2026-12-09", "hasta": "2026-12-10"}),
        ("energia_generada", {"desde": "2026-12-09", "hasta": "2026-12-10"}),
        ("balance_energia", {"desde": "2026-12-09T09:00", "hasta": "2026-12-10"}),
        ("comparar_periodos", {"variable": "heatsink_temperature_c", "desde_a": "2026-12-08T09:00", "hasta_a": "2026-12-08T12:00",
                               "desde_b": "2026-12-09T09:00", "hasta_b": "2026-12-09T23:00"}),
        ("historico", {"variable": "heatsink_temperature_c", "desde": "2026-12-09T13:00", "hasta": "2026-12-09T15:00"}),
    ])
    assert not any(e for e, _ in r[:5]), [v for e, v in r if e]
    assert r[0][1]["summary"]["mean"] == 40.0 and r[0][1]["end_exclusive"].startswith("2026-12-09T12:00")
    assert r[1][1]["hasta"] == "2026-12-09T12:00-05:00" and r[3][1]["hasta"] == "2026-12-09T12:00-05:00"
    assert r[4][1]["period_b"]["end_exclusive"].startswith("2026-12-09T12:00")
    assert r[5][0] and "«desde» no puede ser una fecha futura" in r[5][1]


def test_datos_personales_se_pueden_ocultar(config):
    import dataclasses
    [(_, f)] = usar(dataclasses.replace(config, datos_personales=False), [("factura_ebsa", {"id": 1})])
    assert f["datos"]["cliente"]["nombre"] == "(oculto)" and f["datos"]["cuenta"] == "(oculto)"
    assert f["datos"]["totalPagar"] == 1858410


def test_errores_de_uso_llegan_claros(config):
    r = usar(config, [("historico", {"variable": "ac_power_w", "desde": "2026-10-01", "hasta": "2026-12-09"}),
                      ("historico", {"variable": "no_existe"}), ("factura_ebsa", {"id": 99}),
                      ("alertas", {"desde": "ayer"})])
    assert all(e for e, _ in r)
    assert "30 días" in r[0][1] and "inválidas" in r[1][1] and "No existe" in r[2][1] and "fecha" in r[3][1]


def test_lectura_registrar_corregir_borrar_con_registro(config):
    r = usar(config, [("registrar_lectura_medidor", {"fecha_hora": "2026-12-09T11:30", "importacion_kwh": 41720.5, "nota": "foto"})])
    lid = r[0][1]["lectura"]["id"]
    r += usar(config, [("corregir_lectura_medidor", {"id": lid, "importacion_kwh": 41721.0}),
                       ("borrar_lectura_medidor", {"id": lid}), ("lecturas_medidor", {})])
    assert not any(e for e, _ in r)
    assert r[1][1]["antes"]["importacion_kwh"] == 41720.5 and r[1][1]["ahora"]["importacion_kwh"] == 41721.0
    assert r[1][1]["ahora"]["nota"] == "foto"                                   # lo no indicado se conserva
    assert r[3][1]["total"] == 1
    acciones = registro.ultimas(config.registro_db)
    assert [a["herramienta"] for a in acciones] == ["borrar_lectura_medidor", "corregir_lectura_medidor", "registrar_lectura_medidor"]
    assert acciones[0]["antes"]["importacion_kwh"] == 41721.0 and acciones[0]["despues"] is None


def test_factura_ebsa_duplicada_editar_y_sugerencia(config):
    otra = {**EBSA, "mes": "2026-12", "desde": "2026-11-24", "hasta": "2026-12-24", "documento": "D-2"}
    r = usar(config, [("registrar_factura_ebsa", {"datos": EBSA}), ("registrar_factura_ebsa", {"datos": otra})])
    assert r[0][0] and "Parece repetida" in r[0][1]
    nueva = r[1][1]
    s = nueva["sugerencia_medidor"]
    assert s["tarifa_kwh"] == 956.8596 and s["consumo_kwh"] == 944
    assert {c["concepto"]: c["tipo"] for c in s["cargos"]} == {"CONTRIBUCIONES": "variable", "Penalización Prog Ahorro": "variable",
                                                              "Alumbrado público": "otro"}          # sin la línea de la energía
    r = usar(config, [("editar_factura_ebsa", {"id": nueva["id"], "cambios": {"activa": {"totalConsumo": 480}, "totalPagar": 700000}}),
                      ("factura_ebsa", {"id": nueva["id"]}), ("historial_factura_ebsa", {"id": nueva["id"]}),
                      ("registrar_factura_medidor", {"factura": s}), ("registrar_factura_medidor", {"factura": s})])
    assert not r[0][0]
    ficha = r[1][1]["datos"]
    assert ficha["activa"]["totalConsumo"] == 480 and ficha["activa"]["anterior"] == 40534   # el grupo se mezcla
    assert r[2][1]["versiones"][0]["datos"]["totalPagar"] == 1858410
    assert not r[3][0] and r[4][0] and "Ya hay una factura de Medidor" in r[4][1]


def test_borrado_de_factura_con_archivo_se_niega(config, tmp_path, monkeypatch):
    import hashlib
    monkeypatch.setattr(facturas, "ARCHIVOS", tmp_path / "archivos")
    contenido = b"%PDF-1.4 prueba"
    sha = hashlib.sha256(contenido).hexdigest()
    (tmp_path / "archivos").mkdir()
    (tmp_path / "archivos" / f"{sha}.pdf").write_bytes(contenido)
    facturas.apply({"accion": "registrar_archivo", "factura_id": 1, "tipo": "application/pdf", "sha256": sha}, config.facturas_db)
    [(error, texto)] = usar(config, [("borrar_factura_ebsa", {"id": 1})])
    assert error and "archivo" in texto
    assert facturas.overview(config.facturas_db)["facturas"]


def test_factura_medidor_editar_parcial_y_borrar(config):
    f = {"desde": "2026-10-18", "hasta": "2026-11-24", "lectura_anterior": 40534, "lectura_actual": 41478, "consumo_kwh": 944, "tarifa_kwh": 956.86, "total": 1858410,
         "cargos": [{"concepto": "Contribución", "tipo": "variable", "valor": 180655}]}
    r = usar(config, [("registrar_factura_medidor", {"factura": f})])
    fid = r[0][1]["factura"]["id"]
    r = usar(config, [("editar_factura_medidor", {"id": fid, "cambios": {"total": 1800000}}), ("estimar_factura", {})])
    assert r[1][1]["available"] is False and "lecturas" in r[1][1]["reason"]       # una sola lectura no alcanza
    r = usar(config, [("registrar_lectura_medidor", {"fecha_hora": "2026-12-07T12:00", "importacion_kwh": 41600}),
                      ("editar_factura_medidor", {"id": fid, "cambios": {"total": 1800000}}), ("estimar_factura", {}),
                      ("borrar_factura_medidor", {"id": fid})])
    r = r[1:]
    assert not any(e for e, _ in r)
    assert r[0][1]["factura"]["total"] == 1800000 and r[0][1]["factura"]["cargos"][0]["concepto"] == "Contribución"
    assert r[1][1]["available"] is True and r[1][1]["valor"]["total"] > 0
    assert registro.ultimas(config.registro_db)[0]["antes"]["total"] == 1800000


def test_configurar_conserva_lo_no_indicado(config):
    [(e, r)] = usar(config, [("configurar_medidor", {"tipo": "convencional", "modelo": "C52"})])
    assert not e and r["medidor"]["marca"] == "PAFAL" and r["medidor"]["modelo"] == "C52" and r["medidor"]["exportacion"] == "retrocede"
    assert r["nuevo_medidor"] is False


def test_sin_permiso_de_escritura_y_limite_por_hora(config):
    import dataclasses
    solo = dataclasses.replace(config, escritura=frozenset())
    [(e, texto)] = usar(solo, [("registrar_lectura_medidor", {"fecha_hora": "2026-12-09T11:00", "importacion_kwh": 41700})])
    assert e and "solo de consulta" in texto
    limitado = dataclasses.replace(config, max_escrituras_hora=2)
    r = usar(limitado, [("configurar_medidor", {"tipo": "convencional"})] * 3)
    assert [e for e, _ in r] == [False, False, True] and "Límite" in r[2][1]


def test_validacion_del_modulo_llega_y_queda_registrada(config):
    [(e, texto)] = usar(config, [("registrar_lectura_medidor", {"fecha_hora": "2030-01-01", "importacion_kwh": 1})])
    assert e and "futura" in texto
    [a] = registro.ultimas(config.registro_db)
    assert a["ok"] is False and "futura" in a["resultado"]["error"]


def test_resultado_demasiado_grande(config):
    import dataclasses
    [(e, texto)] = usar(dataclasses.replace(config, max_caracteres=500), [("info_sistema", {})])
    assert e and "demasiado grande" in texto
