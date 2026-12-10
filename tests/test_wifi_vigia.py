"""Vigía del Wi-Fi (deploy/red/unsua-wifi-vigia.sh) con ip, ping, nmcli, iw y systemctl simulados."""
import os
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "deploy/red/unsua-wifi-vigia.sh"


@pytest.fixture
def vigia(tmp_path):
    bin_ = tmp_path / "bin"; bin_.mkdir()
    calls = tmp_path / "calls"; calls.write_text("")
    ping_ok = tmp_path / "ping_ok"
    stubs = {
        "ip": 'echo "default via 192.168.128.1 dev wlan0 proto dhcp"',
        "ping": f'[ -f "{ping_ok}" ]',
        "sleep": "true",
    }
    for name in ("nmcli", "iw", "systemctl"):
        stubs[name] = f'echo "{name} $*" >> "{calls}"'
    for name, body in stubs.items():
        p = bin_ / name; p.write_text(f"#!/bin/bash\n{body}\n"); p.chmod(0o755)
    env = {**os.environ, "PATH": f"{bin_}:{os.environ['PATH']}",
           "UNSUA_VIGIA_RUN": str(tmp_path / "run"), "UNSUA_VIGIA_LIB": str(tmp_path / "lib")}

    class V:
        lib = tmp_path / "lib"
        def run(self, ok=False):
            ping_ok.write_text("") if ok else ping_ok.unlink(missing_ok=True)
            r = subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=10)
            assert r.returncode == 0, r.stderr
            return r.stdout
        def calls(self):
            return calls.read_text().splitlines()
    return V()


def test_router_answers_nothing_happens(vigia):
    assert vigia.run(ok=True) == ""
    assert vigia.calls() == []


def test_three_minutes_without_router_restarts_wifi(vigia):
    vigia.run(); vigia.run()
    assert vigia.calls() == []
    assert "Reiniciando el Wi-Fi (1/3)" in vigia.run()
    assert vigia.calls() == ["nmcli radio wifi off", "nmcli radio wifi on", "iw dev wlan0 set power_save off"]


def test_one_good_minute_resets_the_count(vigia):
    vigia.run(); vigia.run()
    assert vigia.run(ok=True) == ""
    vigia.run(); vigia.run()
    assert vigia.calls() == []


def test_recovery_is_logged(vigia):
    for _ in range(3): vigia.run()
    assert vigia.run(ok=True) == "Wi-Fi recuperado\n"


def test_reboots_after_three_failed_restarts_then_waits_six_hours(vigia):
    for _ in range(9): vigia.run()                  # 3 reinicios del Wi-Fi
    assert [c for c in vigia.calls() if c.startswith("systemctl")] == []
    for _ in range(3): vigia.run()
    assert vigia.calls()[-1] == "systemctl reboot"
    assert (vigia.lib / "ultimo-reinicio").exists()
    # Tras el reinicio (estado de /run limpio) sigue sin red: vuelve a probar el Wi-Fi,
    # pero no reinicia otra vez antes de 6 horas.
    for _ in range(12): vigia.run()
    assert sum(c == "systemctl reboot" for c in vigia.calls()) == 1
