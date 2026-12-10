"""Medidor de la frontera: energía calculada con muestras reales del SEC-C, lecturas físicas y facturas."""
import json
import sqlite3
import pytest
from unsua import medidor
from unsua.demand import BASE, poll_meter
from unsua.medidor import Energy, Invalid, apply, overview
from unsua.saj import reader
from test_demand import NIGHT, adapter, frame

H = 1764000000 // 3600 * 3600  # una hora en punto


def capture(db, samples):
    for stamp, words in samples:
        a, _ = adapter(words)
        poll_meter(a, db, stamp)


@pytest.fixture(autouse=True)
def dbs(tmp_path, monkeypatch):
    # Ninguna prueba debe tocar data/medidor.sqlite3 ni data/saj.sqlite3 de la instalación.
    saj_db, med_db = tmp_path / "saj.sqlite3", tmp_path / "medidor.sqlite3"
    monkeypatch.setattr(medidor, "DB", med_db)
    monkeypatch.setattr(medidor, "SAJ_DB", saj_db)
    return saj_db, med_db


def energy(saj_db, med_db, now):
    return Energy(medidor.connect(med_db), reader(saj_db), now)


def test_each_sample_is_one_minute_and_gaps_are_not_filled(dbs):
    saj_db, med_db = dbs
    # NIGHT: 2142 W importados, sin generación. Tres minutos medidos, dos sin muestra.
    capture(saj_db, [(H, NIGHT), (H + 60, NIGHT), (H + 240, NIGHT)])
    e = energy(saj_db, med_db, H + 300).between(H, H + 300)
    assert e["expectedMinutes"] == 5 and e["coveredMinutes"] == 3 and e["coverage"] == 0.6
    assert e["importKwh"] == round(3 * 2142 / 60 / 1000, 4)
    assert e["exportKwh"] == 0 and e["generationKwh"] == 0 and e["selfKwh"] == 0
    assert e["demandKwh"] == e["importKwh"]
    # Antes de la primera muestra no hay acumulado: None, no cero.
    before = energy(saj_db, med_db, H + 300).between(H - 600, H)
    assert before["importKwh"] is None and before["coveredMinutes"] == 0


def test_solar_and_grid_split_per_sample(dbs):
    saj_db, med_db = dbs
    # 3000 W solares: un minuto exportando 1500 W y otro importando 500 W.
    capture(saj_db, [(H, frame(3000, -1500)), (H + 60, frame(3000, 500))])
    e = energy(saj_db, med_db, H + 120).between(H, H + 120)
    assert e["importKwh"] == round(500 / 60 / 1000, 4)
    assert e["exportKwh"] == round(1500 / 60 / 1000, 4)
    assert e["generationKwh"] == 0.1
    # Autoconsumo = generación − exportación: 1500 + 3000 W.
    assert e["selfKwh"] == round(4500 / 60 / 1000, 4)
    assert e["demandKwh"] == round((1500 + 3500) / 60 / 1000, 4)


def test_settled_hours_are_cached_and_match_raw_sum(dbs):
    saj_db, med_db = dbs
    capture(saj_db, [(H + m * 60, NIGHT) for m in range(0, 70, 7)])
    now = H + 2 * 3600
    first = energy(saj_db, med_db, now).between(H + 30, now)
    con = sqlite3.connect(med_db)
    assert con.execute("SELECT hora,minutos FROM energia_horas").fetchall() == [(H, 9)]  # la hora siguiente aún no está cerrada
    con.close()
    again = energy(saj_db, med_db, now).between(H + 30, now)
    assert first == again and first["coveredMinutes"] == 10
    # Una versión distinta del decodificador no reutiliza horas calculadas con otra.
    con = sqlite3.connect(med_db)
    con.execute("UPDATE energia_horas SET version='otra', import_wh=999999")
    con.commit(); con.close()
    assert energy(saj_db, med_db, now).between(H + 30, now) == first


def test_cache_budget_marks_result_as_pending(dbs, monkeypatch):
    saj_db, med_db = dbs
    capture(saj_db, [(H, NIGHT), (H + 3600, NIGHT), (H + 7200, NIGHT)])
    monkeypatch.setattr(medidor, "FILL_BUDGET", 1)
    e = energy(saj_db, med_db, H + 4 * 3600)
    result = e.between(H, H + 4 * 3600)
    assert not result["complete"] and result["importKwh"] is None and e.pending > 0


def test_conventional_register_with_unconfirmed_export(dbs):
    saj_db, med_db = dbs
    capture(saj_db, [(H + 60, NIGHT), (H + 120, frame(3000, -1500))])
    apply({"accion": "configurar", "tipo": "convencional", "marca": "PAFAL", "modelo": "C52", "constante": 112.5, "anio": 1996, "exportacion": "sin_confirmar"}, med_db, saj_db, H)
    data = apply({"accion": "lectura", "timestamp": H, "importacion_kwh": 41478.0}, med_db, saj_db, H + 30)
    data = overview(med_db, saj_db, H + 180)
    reg = data["registro"]
    imported, exported = round(2142 / 60 / 1000, 4), round(1500 / 60 / 1000, 4)
    assert reg["importacion"] == round(41478 + imported, 4)
    # Si el disco retrocede marcaría la exportación restada; no se elige por la persona.
    assert reg["alternativa"] == round(41478 + imported - exported, 4)
    assert reg["medido"]["coveredMinutes"] == 2 and reg["medido"]["expectedMinutes"] == 3
    apply({"accion": "configurar", "tipo": "convencional", "exportacion": "retrocede"}, med_db, saj_db, H + 200)
    reg = overview(med_db, saj_db, H + 180)["registro"]
    assert reg["importacion"] == round(41478 + imported - exported, 4) and reg["alternativa"] is None
    assert len(overview(med_db, saj_db, H + 180)["medidores"]) == 1  # mismo medidor, corregido


def test_a_mistyped_reading_can_be_corrected(dbs):
    saj_db, med_db = dbs
    capture(saj_db, [(H + 60, NIGHT)])
    apply({"accion": "configurar", "tipo": "convencional", "exportacion": "retrocede"}, med_db, saj_db, H)
    data = apply({"accion": "lectura", "timestamp": H, "importacion_kwh": 414782.0, "nota": "foto"}, med_db, saj_db, H + 30)
    item = data["lecturas"][0]
    data = apply({"accion": "lectura", "id": item["id"], "timestamp": H - 60, "importacion_kwh": 41478.2, "nota": "corregida"}, med_db, saj_db, H + 90)
    assert [(r["id"], r["timestamp"], r["importacion_kwh"], r["nota"], r["registrada"]) for r in data["lecturas"]] == [(item["id"], H - 60, 41478.2, "corregida", H + 30)]
    assert overview(med_db, saj_db, H + 180)["registro"]["importacion"] == round(41478.2 + 2142 / 60 / 1000, 4)
    with pytest.raises(Invalid):
        apply({"accion": "lectura", "id": 999, "timestamp": H, "importacion_kwh": 1.0}, med_db, saj_db, H + 90)
    # Corregirla en su misma hora no choca consigo misma; con otra lectura a esa hora, sí.
    apply({"accion": "lectura", "id": item["id"], "timestamp": H - 60, "importacion_kwh": 41478.0}, med_db, saj_db, H + 90)
    other = apply({"accion": "lectura", "timestamp": H + 60, "importacion_kwh": 41478.1}, med_db, saj_db, H + 90)["lecturas"][1]
    with pytest.raises(Invalid):
        apply({"accion": "lectura", "id": other["id"], "timestamp": H - 60, "importacion_kwh": 41478.1}, med_db, saj_db, H + 90)


def test_a_corrected_reading_still_has_to_fit_a_forward_only_register(dbs):
    saj_db, med_db = dbs
    apply({"accion": "configurar", "tipo": "bidireccional"}, med_db, saj_db, H)
    apply({"accion": "lectura", "timestamp": H, "importacion_kwh": 100.0, "exportacion_kwh": 5.0}, med_db, saj_db, H)
    data = apply({"accion": "lectura", "timestamp": H + 600, "importacion_kwh": 1000.0, "exportacion_kwh": 5.0}, med_db, saj_db, H + 700)
    second = data["lecturas"][1]
    data = apply({"accion": "lectura", "id": second["id"], "timestamp": H + 600, "importacion_kwh": 100.4, "exportacion_kwh": 5.0}, med_db, saj_db, H + 700)
    assert data["lecturas"][1]["importacion_kwh"] == 100.4
    with pytest.raises(Invalid):
        apply({"accion": "lectura", "id": second["id"], "timestamp": H + 600, "importacion_kwh": 99.0, "exportacion_kwh": 5.0}, med_db, saj_db, H + 700)
    # Una lectura de un medidor anterior se corrige en su propio medidor.
    apply({"accion": "configurar", "tipo": "convencional", "exportacion": "sin_confirmar"}, med_db, saj_db, H + 800)
    data = apply({"accion": "lectura", "id": second["id"], "timestamp": H + 600, "importacion_kwh": 100.5, "exportacion_kwh": 5.1}, med_db, saj_db, H + 900)
    old = data["lecturas"][1]
    assert old["medidor_id"] == second["medidor_id"] and old["exportacion_kwh"] == 5.1 and data["registro"] is None


def test_physical_readings_are_compared_with_measured_energy(dbs):
    saj_db, med_db = dbs
    capture(saj_db, [(H + m * 60, NIGHT) for m in range(10)])
    apply({"accion": "configurar", "tipo": "bidireccional"}, med_db, saj_db, H)
    apply({"accion": "lectura", "timestamp": H, "importacion_kwh": 100.0, "exportacion_kwh": 5.0}, med_db, saj_db, H)
    data = apply({"accion": "lectura", "timestamp": H + 600, "importacion_kwh": 100.4, "exportacion_kwh": 5.0}, med_db, saj_db, H + 700)
    second = data["lecturas"][1]["comparacion"]
    assert second["avanceImportacion"] == 0.4 and second["avanceExportacion"] == 0
    assert second["medido"]["importKwh"] == round(10 * 2142 / 60 / 1000, 4) and second["medido"]["coverage"] == 1
    # Un registro bidireccional solo avanza.
    with pytest.raises(Invalid):
        apply({"accion": "lectura", "timestamp": H + 900, "importacion_kwh": 99.0, "exportacion_kwh": 5.0}, med_db, saj_db, H + 1000)
    with pytest.raises(Invalid):
        apply({"accion": "lectura", "timestamp": H + 900, "importacion_kwh": 101.0}, med_db, saj_db, H + 1000)
    with pytest.raises(Invalid):  # futura
        apply({"accion": "lectura", "timestamp": H + 5000, "importacion_kwh": 101.0, "exportacion_kwh": 5.0}, med_db, saj_db, H + 1000)
    # Otro tipo de medidor empieza su propio registro y conserva el anterior.
    data = apply({"accion": "configurar", "tipo": "convencional", "exportacion": "se_detiene"}, med_db, saj_db, H + 1000)
    assert len(data["medidores"]) == 2 and data["registro"] is None and len(data["lecturas"]) == 2


def test_bill_breakdown_and_savings_use_registered_rate(dbs):
    saj_db, med_db = dbs
    from datetime import datetime
    from unsua.saj import ZONE
    day = datetime.fromtimestamp(H, ZONE).date().isoformat()
    capture(saj_db, [(H, frame(3000, -1500)), (H + 60, frame(3000, 500))])
    bill = {"accion": "factura", "desde": day, "hasta": day, "lectura_anterior": 41000, "lectura_actual": 41300,
            "consumo_kwh": 300, "tarifa_kwh": 900.5, "total": 300000,
            "cargos": [{"concepto": "Alumbrado público", "tipo": "otro", "valor": 20000},
                       {"concepto": "Cargo fijo", "tipo": "fijo", "valor": 15375},
                       {"concepto": "Contribución", "tipo": "variable", "valor": 1000}]}
    data = apply(bill, med_db, saj_db, H + 86400 * 2)
    b = data["facturas"][0]
    assert b["calculo"]["energia"] == 270150 and b["calculo"]["cargos"] == {"fijo": 15375, "variable": 1000, "otro": 20000}
    assert b["calculo"]["sinExplicar"] == round(300000 - 270150 - 36375, 2)
    assert b["calculo"]["consumoSegunLecturas"] == 300
    self_kwh = round(4500 / 60 / 1000, 4)
    assert b["ahorro"] == {"kwh": self_kwh, "tarifa": 900.5, "valor": round(self_kwh * 900.5, 2), "cobertura": round(2 / 1440, 4)}
    # Editar conserva el registro; borrar lo quita.
    data = apply({**bill, "id": b["id"], "total": 310000}, med_db, saj_db, H + 86400 * 2)
    assert len(data["facturas"]) == 1 and data["facturas"][0]["total"] == 310000
    assert data["periodoActual"]["tarifa"] == 900.5
    data = apply({"accion": "borrar_factura", "id": b["id"]}, med_db, saj_db, H + 86400 * 2)
    assert data["facturas"] == [] and data["periodoActual"] is None


@pytest.mark.parametrize("change", [{"hasta": "2026-01-01", "desde": "2026-02-01"}, {"tarifa_kwh": -1}, {"consumo_kwh": None},
                                   {"cargos": [{"concepto": "", "tipo": "fijo", "valor": 1}]}, {"cargos": [{"concepto": "X", "tipo": "raro", "valor": 1}]},
                                   {"total": float("inf")}, {"desde": "2026-02-30"}])
def test_invalid_bills_are_rejected(dbs, change):
    saj_db, med_db = dbs
    bill = {"accion": "factura", "desde": "2026-01-01", "hasta": "2026-01-31", "consumo_kwh": 1, "tarifa_kwh": 1, "total": 1, "cargos": []}
    with pytest.raises(Invalid):
        apply({**bill, **change}, med_db, saj_db, H)


def test_live_sample_and_missing_database(dbs):
    saj_db, med_db = dbs
    empty = overview(med_db, saj_db, H)
    assert empty["vivo"]["state"] == "no_attempts" and empty["medidor"] is None and empty["primeraMuestra"] is None
    capture(saj_db, [(H, frame(3000, 500))])
    data = overview(med_db, saj_db, H + 30)
    assert data["vivo"]["state"] == "active"
    assert data["vivo"]["sample"]["import_power_w"] == 500 and data["vivo"]["sample"]["generation_power_w"] == 3000
    assert overview(med_db, saj_db, H + 400)["vivo"]["state"] == "stopped"
    # La web nunca escribe en la base de captura.
    con = sqlite3.connect(saj_db)
    assert not con.execute("SELECT 1 FROM sqlite_master WHERE name='energia_horas'").fetchone()
    con.close()


def test_cli_reports_validation_errors(monkeypatch, capsys, dbs):
    import io, sys
    saj_db, med_db = dbs
    monkeypatch.setattr(sys, "argv", ["medidor", "apply"])
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"accion": "lectura", "timestamp": H, "importacion_kwh": 1})))
    medidor.main()
    assert json.loads(capsys.readouterr().out) == {"error": "Primero indica el tipo de medidor", "invalid": True}


def test_cli_writes_where_it_is_pointed(monkeypatch, capsys, dbs):
    import io, sys
    saj_db, med_db = dbs
    monkeypatch.setattr(sys, "argv", ["medidor", "apply"])
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"accion": "configurar", "tipo": "bidireccional"})))
    medidor.main()
    assert json.loads(capsys.readouterr().out)["medidor"]["tipo"] == "bidireccional"
    assert sqlite3.connect(med_db).execute("SELECT tipo FROM medidores").fetchall() == [("bidireccional",)]
