"""Gráfica a la medida: copia cifras de una consulta del turno, sin aceptar números del modelo."""
import pytest

from unsua.grafica import construir

FACTURAS = {"available": True, "facturas": [
    {"mes": "2026-01", "tarifa_kwh": 884.9164, "consumo_kwh": 821, "componentes_tarifa": {"g": 300.1}},
    {"mes": "2026-02", "tarifa_kwh": 892.71, "consumo_kwh": 944, "componentes_tarifa": {"g": 310.2}},
]}
LECTURAS = {"available": True, "lecturas": [
    {"fecha": "2026-11-24T10:19", "lectura_kwh": 41478.1, "desde_la_anterior": None},
    {"fecha": "2026-11-25T18:31", "lectura_kwh": 41497.4, "desde_la_anterior": {"avance_kwh": 19.3}},
]}


def test_copia_las_cifras_de_la_consulta():
    r = construir([("get_bills", FACTURAS)], "get_bills", "facturas", "mes", ["tarifa_kwh", "componentes_tarifa.g"],
                  "line", "Tarifa por mes", "$/kWh", ["Tarifa", "Generación"])
    assert r["tipo"] == "line" and r["series"][1]["nombre"] == "Generación"
    assert r["datos"] == [{"x": "2026-01", "s0": 884.9164, "s1": 300.1}, {"x": "2026-02", "s0": 892.71, "s1": 310.2}]


def test_campos_anidados_que_faltan_en_una_fila():
    r = construir([("get_meter_readings", LECTURAS)], "get_meter_readings", "lecturas", "fecha", ["desde_la_anterior.avance_kwh"])
    assert [d["s0"] for d in r["datos"]] == [None, 19.3] and r["series"][0]["nombre"] == "desde_la_anterior.avance_kwh"


def test_usa_la_ultima_consulta_valida_de_esa_herramienta():
    vieja = {"available": True, "facturas": [{"mes": "2025-12", "tarifa_kwh": 1.0}]}
    r = construir([("get_bills", vieja), ("get_bills", {"error": "x"}), ("get_bills", FACTURAS)], "get_bills", "facturas", "mes", ["tarifa_kwh"])
    assert len(r["datos"]) == 2


@pytest.mark.parametrize("args,mensaje", [
    (("get_consumption", "dias", "fecha", ["demanda_kwh"]), "Primero consulta get_consumption"),
    (("get_bills", "resumen", "mes", ["tarifa_kwh"]), "Listas disponibles: facturas (campos: mes, tarifa_kwh, consumo_kwh, componentes_tarifa.g)"),
    (("get_bills", "facturas", "mes", ["total"]), "«total» no es un campo"),
    (("get_bills", "facturas", "mes", ["mes"]), "no es numérico"),
    (("get_bills", "facturas", "mes", []), "entre 1 y 4"),
    (("get_bills", "facturas", "mes", ["a", "b", "c", "d", "e"]), "entre 1 y 4"),
])
def test_errores_que_guian_al_modelo(args, mensaje):
    with pytest.raises(ValueError, match=mensaje.replace("(", r"\(").replace(")", r"\)")):
        construir([("get_bills", FACTURAS)], *args)


def test_tipo_invalido_y_consulta_sin_datos():
    with pytest.raises(ValueError, match="bar o line"):
        construir([("get_bills", FACTURAS)], "get_bills", "facturas", "mes", ["tarifa_kwh"], "pie")
    with pytest.raises(ValueError, match="Primero consulta"):
        construir([("get_bills", {"available": False, "reason": "No hay"})], "get_bills", "facturas", "mes", ["tarifa_kwh"])
