"""Radiación satelital: sin red, con respuestas de Open-Meteo simuladas."""
import json
from datetime import date

import pytest

from unsua import irradiancia as ir


def respuesta(dias, falta=None):
    tiempos, valores = [], []
    for d in dias:
        for h in range(24):
            tiempos.append(f"{d}T{h:02d}:00")
            valores.append(None if (d, h) == falta else (500.0 if 6 <= h <= 17 else 0.0))
    return {"hourly": {"time": tiempos, "shortwave_radiation": valores}}


def test_ubicacion_redondea_y_valida(tmp_path):
    p = tmp_path / "ubicacion.json"
    assert ir.ubicacion(p) is None
    p.write_text(json.dumps({"lat": 5.53719, "lon": -73.36781}))
    assert ir.ubicacion(p) == {"lat": 5.54, "lon": -73.37}
    p.write_text(json.dumps({"lat": 5.5, "lon": -73.4, "inclinacion": 10, "azimut": 0}))
    assert ir.ubicacion(p)["inclinacion"] == 10
    p.write_text(json.dumps({"lat": 95, "lon": 0}))
    with pytest.raises(ir.IrradianciaError):
        ir.ubicacion(p)
    p.write_text("{}")
    with pytest.raises(ir.IrradianciaError):
        ir.ubicacion(p)


def test_por_dia_suma_horas_y_descarta_dias_incompletos():
    r = respuesta(["2026-12-01", "2026-12-02"], falta=("2026-12-02", 12))
    assert ir.por_dia(r) == {"2026-12-01": 6.0}   # 12 horas × 500 W/m² = 6 kWh/m²
    # Sin dato a las 06:00 (sol bajo): el día sigue contando; esa hora vale 0.
    r = respuesta(["2026-12-01"], falta=("2026-12-01", 6))
    assert ir.por_dia(r) == {"2026-12-01": 5.5}


def test_diaria_usa_cache_y_no_pide_hoy(tmp_path):
    cache = tmp_path / "irr.sqlite3"
    sitio = {"lat": 5.5, "lon": -73.4}
    pedidos = []
    def pedir(s, inicio, fin):
        pedidos.append((s, inicio, fin))
        return respuesta([d.isoformat() for d in (date(2026, 12, 1), date(2026, 12, 2))])
    hoy = date(2026, 12, 3)
    r = ir.diaria(date(2026, 12, 1), date(2026, 12, 3), hoy, sitio, cache=cache, pedir=pedir)
    assert r == {"2026-12-01": 6.0, "2026-12-02": 6.0}
    assert pedidos == [(sitio, date(2026, 12, 1), date(2026, 12, 2))]   # hoy no se pide
    assert ir.diaria(date(2026, 12, 1), date(2026, 12, 2), hoy, sitio, cache=cache, pedir=pedir) == r
    assert len(pedidos) == 1                                            # segunda vez, desde la caché


def test_pedido_solo_envia_coordenadas(monkeypatch):
    urls = []
    class R:
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def read(self): return b'{"hourly": {}}'
    def falso(req, timeout):
        urls.append(req.full_url)
        return R()
    monkeypatch.setattr(ir, "urlopen", falso)
    ir._pedir({"lat": 5.54, "lon": -73.37}, date(2026, 12, 1), date(2026, 12, 2))
    assert urls[0].startswith(ir.URL + "?latitude=5.54&longitude=-73.37&")
    def roto(req, timeout): raise OSError("sin red")
    monkeypatch.setattr(ir, "urlopen", roto)
    with pytest.raises(ir.IrradianciaError):
        ir._pedir({"lat": 5.54, "lon": -73.37}, date(2026, 12, 1), date(2026, 12, 2))
