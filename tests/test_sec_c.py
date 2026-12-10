"""Búsqueda del SEC-C cuando cambia de IP. Sin red real: sondas y validación simuladas."""
import json
import os
from unittest.mock import Mock

from unsua import sec_c
from unsua.saj import IdentityError
from unsua.storage import AcquisitionError

NO_SEC = "No se pudo conectar al SEC-C por Modbus TCP"
NO_METER = "Sin conexión con el vatímetro a través del SEC-C"
CONFIG = {"transport": "tcp", "host": "192.168.128.3", "port": 502, "meter": "sec-c-v1"}


def test_candidates_same_private_24_without_current():
    hosts = sec_c.candidates("192.168.128.3")
    assert len(hosts) == 253 and "192.168.128.3" not in hosts
    assert hosts[0] == "192.168.128.1" and hosts[-1] == "192.168.128.254"


def test_candidates_refuse_public_names_and_loopback():
    assert sec_c.candidates("8.8.8.8") == []
    assert sec_c.candidates("sec-c.local") == []
    assert sec_c.candidates("127.0.0.1") == []


def test_watch_scans_after_three_minutes_without_connection_then_waits():
    now = [0.0]
    watch = sec_c.Watch(clock=lambda: now[0])
    assert [watch.due([NO_METER, NO_SEC]) for _ in range(3)] == [False, False, True]
    now[0] += 60
    assert watch.due([NO_METER, NO_SEC]) is False          # en espera
    now[0] += sec_c.SCAN_COOLDOWN
    assert watch.due([NO_METER, NO_SEC]) is True


def test_watch_ignores_night_and_resets_on_any_answer():
    watch = sec_c.Watch(clock=lambda: 0)
    asleep = "SAJ 0x8F00: ExceptionResponse(dev_id=1, function_code=131, exception_code=143)"
    assert not any(watch.due([None, asleep]) for _ in range(10))   # vatímetro bien, inversor dormido
    watch.due([NO_METER, NO_SEC]); watch.due([NO_METER, NO_SEC])
    watch.due([None, NO_SEC])                                       # el vatímetro respondió
    assert watch.misses == 0


def test_find_returns_first_open_host_that_validates():
    open_hosts = {"192.168.128.4", "192.168.128.5"}
    checked = []
    def check(config, host, serial):
        checked.append(host)
        return host == "192.168.128.4"
    found = sec_c.find(CONFIG, "R6", probe=lambda h, p: h in open_hosts, check=check)
    assert found == "192.168.128.4" and set(checked) <= open_hosts


def test_find_none_when_nothing_validates():
    assert sec_c.find(CONFIG, "R6", probe=lambda h, p: h == "192.168.128.5", check=lambda *a: False) is None


def _patch(monkeypatch, meter_error=None, inverter_error=None):
    import unsua.demand, unsua.saj
    meter = Mock(); inverter = Mock()
    if meter_error: meter.read.side_effect = meter_error
    if inverter_error: inverter.read.side_effect = inverter_error
    monkeypatch.setattr(unsua.demand, "SecMeterAdapter", lambda config: meter)
    monkeypatch.setattr(unsua.saj, "SajAdapter", lambda config, expected_serial: inverter)


def test_validate_requires_meter(monkeypatch):
    _patch(monkeypatch, meter_error=AcquisitionError("Vatímetro SEC-C sin tensión/frecuencia válida"))
    assert sec_c.validate(CONFIG, "192.168.128.5", "R6") is False


def test_validate_rejects_other_inverter(monkeypatch):
    _patch(monkeypatch, inverter_error=IdentityError("Identidad distinta del R6 validado: X"))
    assert sec_c.validate(CONFIG, "192.168.128.4", "R6") is False


def test_validate_accepts_meter_with_inverter_asleep(monkeypatch):
    _patch(monkeypatch, inverter_error=AcquisitionError("SAJ 0x8F00: ExceptionResponse(exception_code=143)"))
    assert sec_c.validate(CONFIG, "192.168.128.4", "R6") is True


def test_validate_without_meter_needs_inverter(monkeypatch):
    _patch(monkeypatch, inverter_error=AcquisitionError("SAJ 0x8F00: timeout"))
    assert sec_c.validate({**CONFIG, "meter": None}, "192.168.128.4", "R6") is False


def test_save_host_keeps_other_keys_and_private_mode(tmp_path):
    path = tmp_path / "saj-connection.json"
    path.write_text(json.dumps({"transport": "tcp", "host": "192.168.128.3", "tcp_port": 502, "meter": "sec-c-v1"}))
    sec_c.save_host(path, "192.168.128.4")
    assert json.loads(path.read_text()) == {"transport": "tcp", "host": "192.168.128.4", "tcp_port": 502, "meter": "sec-c-v1"}
    assert oct(os.stat(path).st_mode & 0o777) == "0o600"
    assert not (tmp_path / "saj-connection.json.tmp").exists()
