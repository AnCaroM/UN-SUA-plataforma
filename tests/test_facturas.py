import hashlib
import io
import json
import sqlite3
import sys

import pytest

from unsua import facturas
from unsua.facturas import Invalid, apply, overview


@pytest.fixture(autouse=True)
def db(tmp_path, monkeypatch):
    # Ninguna prueba toca data/facturas.sqlite3 ni los originales de la instalación.
    path = tmp_path / "facturas.sqlite3"
    monkeypatch.setattr(facturas, "DB", path)
    monkeypatch.setattr(facturas, "ARCHIVOS", tmp_path / "archivos")
    return path


def nov(**cambios):
    """Cifras de una factura real de noviembre de 2026, sin datos personales."""
    datos = {
        "cuenta": "1000", "documento": "D-1", "mes": "2026-11", "desde": "2026-10-18", "hasta": "2026-11-24",
        "tipoLiquidacion": "MENSUAL", "tipoLectura": "Toma Exitosa", "generacion": "2026-11-24T08:39",
        "historico": {"meses": [{"mes": "2026-06", "kwh": 737}, {"mes": "2026-10", "kwh": 732}], "promedio": 807},
        "activa": {"anterior": 40534, "actual": 41478, "factor": 1, "consumoMes": 944, "totalConsumo": 944},
        "tecnicos": {"estrato": "3", "claseServicio": "COMERCIAL"},
        "liquidacion": {"valorUnitario": 956.8596, "kwhSubsidiados": 0, "porcentaje": 20, "valorVenta": 903275, "subsidioContribucion": 180655},
        "cu": {"g": 326.92, "t": 49.64, "d": 289.66, "cv": 163.36, "pr": 69.58, "r": 57.7, "cf": 0, "cu": 956.8596, "costoDiario": 30109},
        "detalle": [{"concepto": "Valor factura periodo", "valor": 903275}, {"concepto": "CONTRIBUCIONES", "valor": 180655},
                    {"concepto": "Penalización Prog Ahorro", "valor": 638991}, {"concepto": "Ajuste Decena", "valor": -2}],
        "externos": [{"concepto": "I.A.P", "valor": 135491}],
        "totalPeriodo": 1722919, "baseIva": 0, "iva": 0, "pagoOportuno": "2026-12-01", "suspension": "2026-12-01", "totalPagar": 1858410,
        "meta": {"metaKwh": 135, "kwhPenalizados": 795},
    }
    datos.update(cambios)
    return datos


def test_a_bill_is_saved_with_its_shape_and_only_known_fields(db):
    data = apply({"accion": "guardar", "datos": {**nov(), "inventado": 1, "cliente": {"nombre": " Ana ", "otro": "x"}}}, db, 100)
    bill = data["facturas"][0]
    assert data["id"] == bill["id"] and bill["datos"]["totalPagar"] == 1858410 and bill["datos"]["cliente"] == {"nombre": "Ana", "direccion": "", "municipio": ""}
    assert "inventado" not in bill["datos"] and bill["datos"]["activa"]["prefacturado"] is None
    assert bill["datos"]["detalle"][3] == {"concepto": "Ajuste Decena", "valor": -2} and bill["cambios"] == 0
    assert sqlite3.connect(db).execute("SELECT mes,consumo_kwh,total FROM facturas").fetchall() == [("2026-11", 944, 1858410)]


@pytest.mark.parametrize("cambios,mensaje", [
    ({"mes": ""}, "mes"), ({"desde": "2026-11-24"}, "periodo"), ({"hasta": "24/11/2026"}, "fecha"),
    ({"totalPagar": None}, "total"), ({"activa": {"anterior": 1}}, "consumo"), ({"totalPagar": "1.858.410"}, "número"),
    ({"totalPagar": float("inf")}, "número"), ({"generacion": "2026-11-24"}, "fecha"), ({"detalle": [1]}, "línea"),
    ({"cuenta": "x" * 300}, "texto"),
])
def test_invalid_bills_are_rejected(db, cambios, mensaje):
    with pytest.raises(Invalid, match=mensaje):
        apply({"accion": "guardar", "datos": nov(**cambios)}, db, 100)


def test_editing_keeps_the_previous_version(db):
    item = apply({"accion": "guardar", "datos": nov()}, db, 100)["id"]
    data = apply({"accion": "guardar", "id": item, "datos": nov(totalPagar=1858400)}, db, 200)
    bill = data["facturas"][0]
    assert bill["datos"]["totalPagar"] == 1858400 and bill["cambios"] == 1 and bill["actualizada"] == 200 and bill["creada"] == 100
    assert apply({"accion": "historial", "id": item}, db)["cambios"][0]["antes"]["totalPagar"] == 1858410
    apply({"accion": "guardar", "id": item, "datos": nov(totalPagar=1858400)}, db, 300)  # sin cambios, sin versión nueva
    assert overview(db)["facturas"][0]["cambios"] == 1
    with pytest.raises(Invalid):
        apply({"accion": "guardar", "id": 99, "datos": nov()}, db, 300)


def test_duplicates_are_found_before_saving(db):
    item = apply({"accion": "guardar", "datos": nov()}, db, 100)["id"]
    assert apply({"accion": "revisar", "datos": nov(documento="D-2")}, db)["duplicados"][0]["motivos"] == ["mismo periodo"]
    assert apply({"accion": "revisar", "datos": nov(desde="2026-10-20")}, db)["duplicados"][0]["motivos"] == ["mismo documento equivalente", "mismo mes de servicio"]
    assert apply({"accion": "revisar", "datos": nov(documento="D-2", cuenta="2000")}, db)["duplicados"] == []
    assert apply({"accion": "revisar", "id": item, "datos": nov()}, db)["duplicados"] == []  # la misma, al editarla


def test_originals_are_registered_and_removed_with_the_bill(db):
    item = apply({"accion": "guardar", "datos": nov()}, db, 100)["id"]
    content = b"%PDF-1.4 factura"
    sha = hashlib.sha256(content).hexdigest()
    with pytest.raises(Invalid, match="completo"):
        apply({"accion": "registrar_archivo", "factura_id": item, "tipo": "application/pdf", "sha256": sha, "nombre": "nov.pdf"}, db, 110)
    facturas.ARCHIVOS.mkdir()
    facturas.file_path(sha, "application/pdf").write_bytes(content)
    with pytest.raises(Invalid):
        apply({"accion": "registrar_archivo", "factura_id": item, "tipo": "text/html", "sha256": sha}, db, 110)
    data = apply({"accion": "registrar_archivo", "factura_id": item, "tipo": "application/pdf", "sha256": sha, "nombre": "nov.pdf"}, db, 110)
    archivo = data["facturas"][0]["archivos"][0]
    assert archivo["nombre"] == "nov.pdf" and archivo["bytes"] == len(content)
    assert apply({"accion": "archivo", "id": archivo["id"]}, db)["ruta"].endswith(f"{sha}.pdf")
    apply({"accion": "borrar", "id": item}, db)
    assert overview(db)["facturas"] == [] and not facturas.file_path(sha, "application/pdf").exists()


def test_a_shared_original_is_kept_until_nothing_uses_it(db):
    a = apply({"accion": "guardar", "datos": nov()}, db, 100)["id"]
    b = apply({"accion": "guardar", "datos": nov(mes="2026-12", desde="2026-11-24", hasta="2026-12-24", documento="D-2")}, db, 100)["id"]
    facturas.ARCHIVOS.mkdir()
    sha = hashlib.sha256(b"x").hexdigest()
    facturas.file_path(sha, "image/jpeg").write_bytes(b"x")
    for item in (a, b):
        apply({"accion": "registrar_archivo", "factura_id": item, "tipo": "image/jpeg", "sha256": sha}, db, 110)
    first = overview(db)["facturas"][0]["archivos"][0]["id"]
    apply({"accion": "borrar_archivo", "id": first}, db)
    assert facturas.file_path(sha, "image/jpeg").exists()
    apply({"accion": "borrar", "id": b}, db)
    assert not facturas.file_path(sha, "image/jpeg").exists()


def test_cli_writes_where_it_is_pointed(monkeypatch, capsys, db):
    monkeypatch.setattr(sys, "argv", ["facturas", "apply"])
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"accion": "guardar", "datos": nov()})))
    facturas.main()
    assert json.loads(capsys.readouterr().out)["facturas"][0]["datos"]["mes"] == "2026-11"
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"accion": "guardar", "datos": nov(mes="")})))
    facturas.main()
    assert json.loads(capsys.readouterr().out) == {"error": "Falta el mes de servicio", "invalid": True}
    assert sqlite3.connect(db).execute("SELECT COUNT(*) FROM facturas").fetchone() == (1,)


def test_a_rejected_original_does_not_stay_on_disk(db):
    item = apply({"accion": "guardar", "datos": nov()}, db, 100)["id"]
    facturas.ARCHIVOS.mkdir()
    sha = hashlib.sha256(b"y").hexdigest()
    facturas.file_path(sha, "image/png").write_bytes(b"y")
    with pytest.raises(Invalid):
        apply({"accion": "registrar_archivo", "factura_id": item + 1, "tipo": "image/png", "sha256": sha}, db, 110)
    assert not facturas.file_path(sha, "image/png").exists()
